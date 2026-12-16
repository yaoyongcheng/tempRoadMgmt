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
import { LIVE_DEVICE_LEGEND, liveDeviceOf } from '@/utils/liveRoads'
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
 * 版面与「选择占道位置」完全同一套：地图在上、白色抽屉在下，
 * 抓手可上下拖（peek / half / tall 三档吸附），点地图空白 / 缩放 / 平移自动收起。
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
  }>(),
  { showUnit: true },
)

const auth = useAuthStore()
const map = useMapStore()

/* --------------------------- 地图 / 信息抽屉 --------------------------- */

/** 与选段页共用同一份档位与吸附规则，两个页面手感一致 */
const workEl = ref<HTMLElement | null>(null)
const {
  workH,
  panelH,
  stop: panelStop,
  dragging: panelDragging,
  full: mapFull,
  toggleFull,
  collapse: collapsePanel,
  onGrabDown,
  onGrabMove,
  onGrabUp,
  onGrabClick,
} = useMapSheet(workEl)

/** 地图交互（点空白 / 缩放 / 平移）：收起抽屉，地图占更大区域 */
function onMapAct(): void {
  collapsePanel()
}

/**
 * 地图当前高度 = 容器高 - 抽屉高。
 * 抽屉拉到 tall 档时地图只剩 200 上下，图例（贴底 40px）会压住车辆气泡，
 * 这时候收起图例，把这点高度让给地图；拉回来再显示。
 */
const mapH = computed(() => Math.max(0, workH.value - panelH.value))
/** 有占道点位时才出图例；抽屉拉到 tall 档地图太矮时先收起，避免压住气泡 */
const hasPoints = computed(() => points.value.length > 0)
const showLegend = computed(() => hasPoints.value && mapH.value >= 240)

/** 地图组件实例：用于「复位」按钮恢复初始视图 */
const mapRef = ref<InstanceType<typeof SiteMapView> | null>(null)

function resetMap(): void {
  mapRef.value?.reset()
}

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

/** 气泡里要不要带申请单位（四字别名）：劳务端不带，管理端带 */
const unitText = computed(() => (props.showUnit === false ? '' : unitAlias(props.app)))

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
    <div class="map-stage">
      <button type="button" class="map-full map-top-btn" @click="resetMap">复位</button>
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
        :tap-locked="mapFull"
        :show-reset="false"
        @user-act="onMapAct"
        @road-click="onMapAct"
        @bubble-click="onMapAct"
      />
      <!-- 车辆图例：与实时地图「全部占道」一致（六类车型 + 各自形状 / 颜色），纯说明不吃指针 -->
      <div v-if="showLegend" class="vehicle-legend map-legend live-legend device-legend">
        <span v-for="item in LIVE_DEVICE_LEGEND" :key="item.name">
          <DeviceShapeGlyph :shape="item.shape" :color="item.color" />
          {{ item.name }}
        </span>
      </div>
    </div>

    <!-- 信息抽屉：与「选择占道位置」同一个抓手 / 档位 / 动画 -->
    <div
      v-if="!mapFull"
      :class="['sheet-panel', { 'is-dragging': panelDragging, 'is-peek': panelStop === 'peek' }]"
      :style="{ height: panelH ? panelH + 'px' : undefined }"
    >
      <div
        class="sheet-grab"
        role="button"
        tabindex="0"
        :aria-label="panelStop === 'peek' ? '上拉查看单据信息' : '下滑收起单据信息'"
        :aria-expanded="panelStop !== 'peek'"
        @pointerdown="onGrabDown"
        @pointermove="onGrabMove"
        @pointerup="onGrabUp"
        @pointercancel="onGrabUp"
        @click="onGrabClick"
        @keydown.enter.prevent="onGrabClick"
        @keydown.space.prevent="onGrabClick"
      >
        <i aria-hidden="true" />
        <b>单据信息</b>
        <em>{{ panelStop === 'peek' ? '上拉查看' : '下滑收起' }}</em>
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

        <!-- 申请内容：字段与顺序按设计稿（单位 / 联系人 / 原因 / 申请时段 / 占道时间 / 安全措施） -->
        <section class="block">
          <h3>申请内容</h3>
          <div v-if="showUnit !== false" class="kv"><span>申请单位</span><b>{{ unitFullName(app) || '—' }}</b></div>
          <div class="kv"><span>联系人</span><b>{{ app.contact }} {{ app.phone }}</b></div>
          <div class="kv"><span>申请原因</span><b>{{ app.reason?.trim() || '—' }}</b></div>
          <div class="kv">
            <span>申请时段</span>
            <b>{{ applyPeriodText({ date: app.date, endDate: app.applyEndDate, startTime: app.startTime }) }}</b>
          </div>
          <div class="kv">
            <span>占道时间</span>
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
