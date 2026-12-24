<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Application } from '@/types'
import { useAuthStore } from '@/stores/auth'
import { useMapStore } from '@/stores/map'
import { useMapSheet } from '@/composables/useMapSheet'
import { roadLengthM, statusSentence, unitAlias, unitFullName } from '@/utils/format'
import { approvalTimeline } from '@/utils/approval'
import { buildAppPoints, type AppPoint } from '@/utils/points'
import { pointBubbles, roadMapColors } from '@/utils/occupyView'
import { liveDeviceOf } from '@/utils/liveRoads'
import { vehicleLegends } from '@/utils/mapLegends'
import { applyPeriodText, formatIsoCn, occupySpanText } from '@/utils/time'
import SiteMapView from '@/components/map/SiteMapView.vue'
import DeviceShapeGlyph from '@/components/map/DeviceShapeGlyph.vue'
import OccupySummary from '@/components/ui/OccupySummary.vue'
import StatusPill from '@/components/ui/StatusPill.vue'

/**
 * 申请详情的主体：地图 + 信息抽屉。
 *
 * 劳务端的「申请详情」与管理端的「审批详情」是同一个页面 —— 同样的地图抽屉、
 * 同样的三块内容（占道信息汇总 / 申请内容 / 审批记录），差别只在底部操作条：
 * 劳务是撤回 / 重提，管理端是驳回 / 通过。所以这里把主体收成一份组件，
 * 两个页面各自只负责外壳（AppShell）与操作条，样式与交互不会再各演化一套。
 *
 * 详情的版面是「单页整体滚动」：地图在上、白色信息面板紧贴地图下方，二者同在
 * `.sheet-work` 这一条纵向滚动容器里，手指上滑 / 下滑时地图与抽屉作为整体同步滚动，
 * 没有各自独立的滚动区，也不会互相错位或遮挡。
 *
 * 地图默认只读：未点右上角「全屏」前禁用缩放 / 拖动 / 平移（`interactive=false`），
 * 地图区域上的纵向滑动直接交给页面整体滚动；只有进入全屏后才开启地图交互。
 */
// 注意：showUnit 必须显式给默认值。Vue 对未传的 Boolean prop 默认按 false 处理，
// 不写 withDefaults 的话管理端（不传该 prop）也会跟着隐藏单位。
const props = withDefaults(
  defineProps<{
    app: Application
    /** 抽屉底部是否需要给操作条留白（有操作条时留，没有时补齐） */
    hasAction?: boolean
    /**
     * 是否展示「申请单位」（申请内容里的一行 + 地图气泡的第一段）。
     *
     * 劳务分包只能看自己提交的单，单位就是自己，没必要重复；管理端（片区经理 / 场保部）
     * 要看是谁报的，默认展示。默认 true，不传即与改动前一致。
     */
    showUnit?: boolean
    /**
     * 地图气泡首段是否展示申请单位（四字别名）。
     *
     * 劳务端申请内容里不重复展示归属自己的单位，但地图气泡仍需要标出申请单位；
     * 不传时跟随 `showUnit`：管理端默认展示、劳务端由页面显式开启。
     */
    bubbleUnit?: boolean
  }>(),
  { showUnit: true, bubbleUnit: false },
)

const auth = useAuthStore()
const map = useMapStore()

/** 占道区域（A/B/C/D 片区）：详情 / 审批详情在「申请原因」下方展示；旧单据没有区域时显示占位 */
const district = computed(() => {
  const id = props.app.districtId
  if (id == null) return null
  return map.districts.find((item) => item.id === id) ?? null
})
const districtText = computed(() => {
  if (props.app.districtId == null) return '—'
  return district.value?.name ?? `片区 #${props.app.districtId}`
})

/* --------------------------- 地图 / 信息抽屉 --------------------------- */

/** 与选段页共用同一份档位与吸附规则，两个页面手感一致 */
const workEl = ref<HTMLElement | null>(null)
const {
  workH,
  workW,
  openH,
  full: mapFull,
  toggleFull,
} = useMapSheet(workEl)

/** 底图取景比例（高 / 宽）：当前底图 viewBox 为 0 0 400 308，解析失败按同一比例兜底 */
const mapAspect = computed(() => {
  const parts = map.viewBox.trim().split(/[\s,]+/).map(Number)
  const w = Number.isFinite(parts[2]) && parts[2] > 0 ? parts[2] : 400
  const h = Number.isFinite(parts[3]) && parts[3] > 0 ? parts[3] : 308
  return h / w
})

/**
 * 地图区域高度：
 * - 全屏：占满容器；
 * - 普通态：在「首屏可用高度（容器高 - 第一级抽屉高）」内，按底图取景比例取高。
 *
 * 底图是横向取景（400×308），而主屏独立窗口没有浏览器地址栏，可用高度更大；
 * 若容器仍按首屏高度硬撑，SVG 会以 meet 等比居中，在地图上下各留一大块纯灰空白。
 * 改为按底图比例自适应后，地图画面正好铺满容器，白面板紧贴地图下缘，无多余留白；
 * 可用高度不足时仍以可用高度封顶，普通浏览器短视口下不会挤压下方信息。
 */
const mapH = computed(() => {
  if (!workH.value) return 0
  if (mapFull.value) return workH.value
  const avail = Math.max(0, workH.value - openH.value)
  const fit = workW.value > 0 ? Math.round(workW.value * mapAspect.value) : 0
  return fit > 0 ? Math.min(avail, fit) : avail
})
/** 图例：读取 /api/meta 启用中的车辆图例（与实时地图 / 总图一致） */
const deviceLegends = computed(() => vehicleLegends())
/** 有占道点位时才出图例；地图太矮时收起图例，避免压住气泡 */
const hasPoints = computed(() => points.value.length > 0)
const showLegend = computed(() => hasPoints.value && mapH.value >= 240 && deviceLegends.value.length > 0)

/** 地图组件实例：用于「复位」按钮恢复初始视图 */
const mapRef = ref<InstanceType<typeof SiteMapView> | null>(null)

function resetMap(): void {
  mapRef.value?.reset()
}

/**
 * 退出全屏时把地图视图复位到初始化状态（x=0 / y=0 / scale=1）。
 *
 * 全屏期间允许缩放和平移，视图状态 tf 保存在地图组件内部；退出全屏只改变地图容器尺寸，
 * 若不复位，全屏时累积的缩放与偏移会被带回原页面，并按较小的视口重新夹取，表现为原页面
 * 地图被意外放大、缩小或移出原位。等容器尺寸切回后再复位（flush: 'post'），并用 silent
 * 避免把这次程序化复位误报成用户缩放。
 */
watch(
  mapFull,
  (full) => {
    if (full) return
    mapRef.value?.reset({ silent: true })
  },
  { flush: 'post' },
)

/* ------------------------------ 申请点位 ------------------------------ */

/** 点位来自用户填表时在选段页标记/生成的内容，用于地图标记与气泡 */
const points = ref<AppPoint[]>([])

function rebuildPoints(): void {
  try {
    points.value = buildAppPoints(props.app, map.features)
  } catch (error) {
    // 点位解析异常不影响单据其余内容，地图上少画几个点即可
    points.value = []
    console.error('[apply-detail] 解析点位失败', error)
  }
}

/**
 * 地图上的点位：只读（详情页不提供拖动），点位旁不显示序号角标。
 * 点位形状与颜色跟图例 / 实时地图同一口径（按车型取 □ ○ ◇ △ ☆ ◎ 与对应色），
 * 没登记车辆的兜底点位归入「其他」。
 */
const appMarkers = computed(() =>
  points.value.map((point) => {
    const feature = map.feature(point.featureId)
    const length = feature ? roadLengthM(feature) : 0
    const device = liveDeviceOf(point.vehicle?.type)
    return {
      id: point.id,
      featureId: point.featureId,
      atM: point.atM ?? 0,
      color: device.color,
      shape: device.shape,
      // 与整条占道路段（详情地图的红色路段）同范围，点位不因 CUSTOM 子区间被夹偏
      minM: 0,
      maxM: length > 0 ? length : undefined,
    }
  }),
)

/** 气泡里要不要带申请单位（四字别名）：管理端默认带，劳务详情页显式开启；申请内容行仍按 showUnit 控制 */
const unitText = computed(() =>
  props.bubbleUnit || props.showUnit !== false ? unitAlias(props.app) : '',
)

/** 地图气泡：申请单位在最前，后面仍是「汽车吊 · 1 辆 · 半幅」，第二行是起止时间 */
const appBubbles = computed(() => pointBubbles(points.value, unitText.value))

/**
 * 路段颜色与导出 PDF 同一套口径：
 * 有点位的路段按幅别取实时地图「仅显示道路」图例色（全幅红 / 半幅黄），
 * 没有点位的路段不给颜色，保持底图道路原本的绿色（不占道）。
 * 与历史审批详情一致：占道路段整条路高亮（不按 CUSTOM 子区间截断）。
 */
const roadColors = computed(() => roadMapColors(props.app.segments))

/** 审批记录：提交申请等操作日志 + 审批节点，按时间升序 */
const timeline = computed(() => approvalTimeline(props.app))

// 单据或地图数据后到都要重建一次，否则路段名会退化成 id
watch(
  () => [props.app.id, map.features.length],
  () => rebuildPoints(),
  { immediate: true },
)
</script>

<template>
  <div ref="workEl" :class="mapFull ? 'sheet-work is-full' : 'sheet-work'">
    <div class="map-stage" :style="!mapFull && mapH ? { height: mapH + 'px' } : undefined">
      <!-- 复位只在全屏（地图可缩放 / 平移）时提供；抽屉态地图只读，不放复位按钮 -->
      <button v-if="mapFull" type="button" class="map-full map-top-btn" @click="resetMap">复位</button>
      <button type="button" class="map-full" :aria-pressed="mapFull" @click="toggleFull">
        {{ mapFull ? '退出全屏' : '全屏' }}
      </button>
      <SiteMapView
        ref="mapRef"
        :selected-ids="app.segments.map((seg) => seg.featureId)"
        :road-colors="roadColors"
        :markers="appMarkers"
        :point-bubbles="appBubbles"
        :marker-draggable="false"
        :interactive="mapFull"
        :tap-locked="mapFull"
        :show-reset="false"
      />
      <!-- 车辆图例：读取管理台启用中的车辆图例（名称 / 形状 / 颜色），纯说明不吃指针 -->
      <div v-if="showLegend" class="vehicle-legend map-legend live-legend device-legend">
        <span v-for="item in deviceLegends" :key="item.id ?? item.vehicleType">
          <DeviceShapeGlyph :shape="item.shape" :color="item.color" />
          {{ item.name }}
        </span>
      </div>
    </div>

    <!-- 信息抽屉：与「选择占道位置」同一个抓手 / 档位 / 动画 -->
    <!-- 详情页信息面板不提供拖拽档位，标题行不再显示顶部横条（仅保留标题） -->
    <div v-if="!mapFull" class="sheet-panel is-fixed">
      <div class="sheet-grab is-fixed">
        <b>单据信息</b>
      </div>

      <div :class="['sheet-scroll', 'detail-scroll', { 'is-last': !hasAction }]">
        <!-- 单据头：单号 + 状态 + 一句话说明 -->
        <div class="between sheet-head">
          <b class="code">{{ app.code }}</b>
          <span class="sheet-head-side">
            <slot name="head-action" />
            <StatusPill :status="app.status" />
          </span>
        </div>
        <span v-if="app.source === 'MANAGER'" class="tag">管理员录入</span>
        <p class="sentence">{{ statusSentence(app.status, app.approval?.adjustNote, auth.isApprover) }}</p>

        <!-- 页面各自补充的内容（管理端：冲突提示 / 调整说明） -->
        <slot name="notice" />

        <div v-if="app.approval?.adjustNote" class="banner">
          调整说明：{{ app.approval.adjustNote }}
        </div>

        <!-- 占道信息汇总：与列表卡片、选段页同一套渲染（一条路段一组车辆行） -->
        <section class="block">
          <h3>占道信息汇总</h3>
          <OccupySummary roads-only :app="app" :features="map.features" />
        </section>

        <!-- 申请内容：字段与顺序按设计稿（单位 / 联系人 / 原因 / 申请时段 / 占道时段 / 安全措施） -->
        <section class="block">
          <h3>申请内容</h3>
          <div v-if="showUnit !== false" class="kv"><span>申请单位</span><b>{{ unitFullName(app) || '—' }}</b></div>
          <div class="kv"><span>联系人</span><b>{{ app.contact }} {{ app.phone }}</b></div>
          <div class="kv"><span>申请原因</span><b>{{ app.reason?.trim() || '—' }}</b></div>
          <div class="kv">
            <span>占道区域</span>
            <b class="district-kv">
              <i v-if="district" :style="{ background: district.color }" aria-hidden="true"></i>
              {{ districtText }}
            </b>
          </div>
          <div class="kv">
            <span>申请时段</span>
            <b>{{ applyPeriodText({ date: app.date, endDate: app.applyEndDate, startTime: app.startTime }) }}</b>
          </div>
          <div class="kv">
            <span>占道时段</span>
            <b>{{
              occupySpanText({
                date: app.date,
                endDate: app.applyEndDate,
                startTime: app.startTime,
                endTime: app.endTime,
              })
            }}</b>
          </div>
          <div class="kv"><span>安全措施</span><b>{{ app.safety.join('、') || '未填' }}</b></div>
        </section>

        <!-- 审批记录：提交申请等操作日志 + 审批节点，按时间升序（对齐设计稿） -->
        <section class="block">
          <h3>审批记录</h3>
          <template v-if="timeline.length">
            <div v-for="row in timeline" :key="row.key" class="approval-node">
              <template v-if="row.kind === 'log'">
                <b>{{ row.action }}</b>
                <span>{{ row.operator }} {{ formatIsoCn(row.time) }}</span>
                <span v-for="change in row.changes" :key="change.field">
                  {{ change.field }}：{{ change.from }} → {{ change.to }}
                </span>
              </template>
              <template v-else-if="row.pending">
                <b>{{ row.dept }}</b>
                <p>{{ row.pending }}</p>
              </template>
              <template v-else>
                <b>{{ row.dept }}</b>
                <p>【{{ row.verdict }}】{{ row.opinion }}</p>
                <span>{{ row.approver }} {{ formatIsoCn(row.time) }}</span>
                <span v-for="change in row.changes" :key="change.field">
                  {{ change.field }}：{{ change.from }} → {{ change.to }}
                </span>
              </template>
            </div>
          </template>
          <p v-else class="hint">还没有记录</p>
        </section>
      </div>
    </div>
  </div>
</template>
