<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { DEVICE_COLORS } from '@/types'
import { useAuthStore } from '@/stores/auth'
import { useMapStore } from '@/stores/map'
import { useMetaStore } from '@/stores/meta'
import { useOccupyStore } from '@/stores/occupy'
import { useUiStore } from '@/stores/ui'
import { useMapSheet } from '@/composables/useMapSheet'
import { ApiError } from '@/api/http'
import { statusSentence } from '@/utils/format'
import { approvalTimeline } from '@/utils/approval'
import { exportApplyPdf } from '@/utils/exportApplyPdf'
import { buildAppPoints, type AppPoint } from '@/utils/points'
import { pointBubbles, roadColorsFor } from '@/utils/occupyView'
import { applyPeriodText, formatIsoCn, occupySpanText } from '@/utils/time'
import AppShell from '@/components/shell/AppShell.vue'
import SiteMapView from '@/components/map/SiteMapView.vue'
import OccupySummary from '@/components/ui/OccupySummary.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import StateView from '@/components/ui/StateView.vue'

/**
 * 申请详情
 *
 * 版面与「选择占道位置」完全同一套：地图在上、白色抽屉在下，
 * 抽屉顶部抓手可上下拖（peek / half / tall 三档吸附），
 * 点地图空白 / 缩放 / 平移自动收起，把高度让给地图。
 * 抽屉里依次是单据头、占道信息汇总、申请内容、审批记录，
 * 底部操作条（撤回 / 修改后重提 / 继续填写）位置与选段页的「确定」一致。
 */
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const map = useMapStore()
const meta = useMetaStore()
const occupy = useOccupyStore()
const ui = useUiStore()

const id = computed(() => String(route.params.id || ''))
const app = computed(() => occupy.find(id.value))
const loading = ref(true)
const loadError = ref('')
const busy = ref(false)
const mine = computed(() => app.value?.ownerId === auth.profile.id)

/** 底部操作：待审批可撤回、驳回可修改重提、草稿可继续填写；已审批等其他状态无操作 */
const action = computed<'withdraw' | 'edit' | 'continue' | null>(() => {
  const item = app.value
  if (!item || !mine.value) return null
  if (item.status === 'PENDING') return 'withdraw'
  if (item.status === 'REJECTED') return 'edit'
  if (item.status === 'DRAFT') return 'continue'
  return null
})

/** 审批记录：提交申请等操作日志 + 审批节点，按时间升序 */
const timeline = computed(() => (app.value ? approvalTimeline(app.value) : []))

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
const showLegend = computed(() => legendTypes.value.length > 0 && mapH.value >= 240)

/** 地图组件实例：用于「复位」按钮恢复初始视图 */
const mapRef = ref<InstanceType<typeof SiteMapView> | null>(null)

function resetMap(): void {
  mapRef.value?.reset()
}

/* ------------------------------ 导出 PDF ------------------------------ */

const exporting = ref(false)

async function onExport(): Promise<void> {
  const item = app.value
  if (!item || exporting.value) return
  exporting.value = true
  try {
    const { result, filename } = await exportApplyPdf(item, {
      baseContent: map.baseContent,
      viewBox: map.viewBox,
      features: map.features,
      labels: map.labels,
      roadLabels: map.roadLabels,
    })
    if (result === 'saved') ui.toast(`已导出 ${filename}`)
    else if (result === 'shared') ui.toast('已导出申请单')
  } catch (error) {
    console.error('[labor-detail] 导出 PDF 失败', error)
    ui.toast('导出失败，请重试')
  } finally {
    exporting.value = false
  }
}

async function load(): Promise<void> {
  loading.value = true
  loadError.value = ''
  // 劳务按 MINE 收口；管理人员不传，后端按角色放行（否则列表有、详情 403）
  const loaded = await occupy.loadDetail(id.value, auth.isApprover ? undefined : 'MINE')
  loading.value = false
  if (!loaded) loadError.value = occupy.error || '没有这张单据'
  rebuildPoints()
}

/* ------------------------------ 申请点位 ------------------------------ */

/** 点位来自用户填表时在选段页标记/生成的内容，用于地图标记与气泡 */
const points = ref<AppPoint[]>([])

function rebuildPoints(): void {
  const item = app.value
  if (!item) {
    points.value = []
    return
  }
  try {
    points.value = buildAppPoints(item, map.features)
  } catch (error) {
    // 点位解析异常不影响单据其余内容，地图上少画几个点即可
    points.value = []
    console.error('[labor-detail] 解析点位失败', error)
  }
}

/** 地图上的点位：只读（详情页不提供拖动），点位旁不显示序号角标 */
const appMarkers = computed(() => {
  const segments = app.value?.segments ?? []
  return points.value.map((point) => {
    const seg = segments.find((item) => item.featureId === point.featureId)
    return {
      id: point.id,
      featureId: point.featureId,
      atM: point.atM ?? 0,
      color: point.color,
      minM: seg ? Math.max(0, seg.startM) : 0,
      maxM: seg && seg.endM > seg.startM ? seg.endM : undefined,
    }
  })
})

/**
 * 地图气泡：标题/副标题按设计稿口径（「汽车吊 · 1 辆 · 半幅」+ 起止时间），
 * 位置与避让仍由地图组件按点位屏幕坐标现算，和点位序号一一对应。
 */
const appBubbles = computed(() => pointBubbles(points.value))

/**
 * 路段高亮色：与导出 PDF 同一套取色（按 segments 顺序取 ROAD_PALETTE），
 * 页面上每条路段一种颜色，和 PDF 里那条路的颜色一致，不再统一涂蓝。
 */
const roadColors = computed(() => roadColorsFor(app.value?.segments ?? []))

/**
 * 地图图例：与选段页同一位置与样式，内容只列这张单真正用到的车辆类型。
 * 一张单通常只有一两种车，把六个类型全铺上既挤又没用；没有点位时整块不出。
 */
const legendTypes = computed(() => {
  const used = new Set<string>()
  for (const point of points.value) {
    if (point.vehicle?.type) used.add(point.vehicle.type)
  }
  const known = meta.data.vehicleTypes.filter((name) => used.has(name))
  const extra = [...used].filter((name) => !meta.data.vehicleTypes.includes(name))
  return [...known, ...extra]
})

// 地图数据后到也要重建一次，否则路段名会退化成 id
watch(
  () => map.features.length,
  () => rebuildPoints(),
)

onMounted(() => {
  void load()
})

async function withdraw(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await occupy.withdraw(id.value)
    ui.toast('已撤回申请')
    router.push('/labor')
  } catch (error) {
    ui.toast(error instanceof ApiError ? error.message : '撤回失败')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <AppShell v-if="!app" title="申请详情" back="/labor">
    <StateView
      :loading="loading"
      :error="loadError"
      :empty="!loading && !loadError ? '没有这张单据' : ''"
      @retry="load"
    />
  </AppShell>

  <AppShell v-else title="申请详情" back="/labor" flush bare>
    <template #right>
      <button type="button" class="topbar-btn" :disabled="exporting" @click="onExport">
        {{ exporting ? '导出中' : '导出PDF' }}
      </button>
    </template>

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
        <!-- 车辆图例：与选段页同一位置（地图底边浮层），纯说明不吃指针 -->
        <div v-if="showLegend" class="vehicle-legend map-legend">
          <span v-for="name in legendTypes" :key="name">
            <i :style="{ background: DEVICE_COLORS[name] || '#6B7785' }" />
            {{ name }}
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

        <div :class="['sheet-scroll', 'detail-scroll', { 'is-last': !action }]">
          <!-- 单据头：单号 + 状态 + 一句话说明 -->
          <div class="between sheet-head">
            <b class="code">{{ app.code }}</b>
            <StatusPill :status="app.status" />
          </div>
          <span v-if="app.source === 'MANAGER'" class="tag">管理员录入</span>
          <p class="sentence">{{ statusSentence(app.status, app.approval?.adjustNote) }}</p>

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
            <div class="kv"><span>申请单位</span><b>{{ app.applicantUnit }}</b></div>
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

    <template v-if="action" #action>
      <template v-if="action === 'withdraw'">
        <button type="button" class="btn ghost" :disabled="busy" @click="withdraw">撤回申请</button>
      </template>
      <template v-else-if="action === 'edit'">
        <button type="button" class="btn primary" @click="router.push(`/labor/edit/${app.id}`)">
          修改后重提
        </button>
      </template>
      <template v-else-if="action === 'continue'">
        <button type="button" class="btn primary" @click="router.push(`/labor/edit/${app.id}`)">
          继续填写
        </button>
      </template>
    </template>
  </AppShell>
</template>
