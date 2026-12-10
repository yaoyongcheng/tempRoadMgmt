<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { FormValue, MapFeature, RoadTone } from '@/types'
import { ROAD_HEX } from '@/types'
import { useAuthStore } from '@/stores/auth'
import { useMapStore } from '@/stores/map'
import { useOccupyStore } from '@/stores/occupy'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import { loadMapPicture, loadMapSnapshot, syncMapSnapshot } from '@/api/map'
import { mapOverviewApplication } from '@/api/mappers'
import { fetchOverview } from '@/api/service'
import type { MapSnapshotVO, OverviewVO } from '@/api/vo'
import { detectFormConflicts } from '@/utils/conflict'
import { formatCnDate, parseISODate, timeOptions, toMinutes, tomorrowISO } from '@/utils/time'
import { occupyText, roadLengthM } from '@/utils/format'
import { makeSegment, step1Issue, step2Issue } from '@/utils/form'
import { focusField } from '@/utils/fieldFocus'
import { shareOverviewPng } from '@/utils/shareMap'
import { roadBandWidth } from '@/utils/roadBand'
import AppShell from '@/components/shell/AppShell.vue'
import SiteMapView from '@/components/map/SiteMapView.vue'
import ApplyFields from '@/components/ui/ApplyFields.vue'
import DualRange from '@/components/ui/DualRange.vue'
import OccupyForm from '@/components/form/OccupyForm.vue'
import BottomSheet from '@/components/ui/BottomSheet.vue'
import type { MapBubble } from '@/components/map/types'

type Span = 'all' | 'morning' | 'afternoon' | 'night' | 'custom'

const SPANS: { id: Span; label: string; start?: string; end?: string }[] = [
  { id: 'all', label: '全天', start: '00:00', end: '24:00' },
  { id: 'morning', label: '上午', start: '06:00', end: '12:00' },
  { id: 'afternoon', label: '下午', start: '12:00', end: '18:00' },
  { id: 'night', label: '夜间', start: '18:00', end: '24:00' },
  { id: 'custom', label: '指定时段' },
]

const auth = useAuthStore()
const map = useMapStore()
const occupy = useOccupyStore()
const ui = useUiStore()
const router = useRouter()

const now = ref(new Date())
const timer = window.setInterval(() => {
  now.value = new Date()
}, 30_000)
onBeforeUnmount(() => window.clearInterval(timer))

const date = ref(tomorrowISO())
const span = ref<Span>('all')
const rangeStart = ref('08:00')
const rangeEnd = ref('18:00')
const roadId = ref<string | null>(null)
/** 底部详情弹层：先点路段展开气泡，点气泡才看详情，避免一碰地图就被弹层盖住 */
const sheetOpen = ref(false)
const creating = ref<FormValue | null>(null)
const ask = ref(false)
const busy = ref(false)
const dateInput = ref<HTMLInputElement | null>(null)

const overview = ref<OverviewVO | null>(null)
const loading = ref(false)
const loadError = ref('')
let requestSeq = 0

/** 源系统地图预览图：懒加载成 objectURL，关闭页面时释放 */
const previewOpen = ref(false)
const previewUrl = ref('')
const previewBusy = ref(false)
const previewSyncing = ref(false)
const previewError = ref('')
/** 源系统截图是 2310×1130 的大图，塞进 440 宽弹层根本看不清，点一下按 2.2 倍放大后再拖动看 */
const previewZoom = ref(false)
/** 当前快照概要：给弹层标明版本、要素数量与同步时刻，避免「点了同步但看不出变了什么」 */
const snapshotInfo = ref<MapSnapshotVO | null>(null)
/** 放大后把视觉中心挪到图中间，省得用户先看到一片空白再自己拖 */
const previewStage = ref<HTMLElement | null>(null)

/** 快照同步时间：只到分钟，够判断新旧 */
const syncedAtText = computed(() => {
  const at = snapshotInfo.value?.fetchedAt
  if (!at) return ''
  const text = at.replace('T', ' ')
  return text.slice(0, 16)
})

const snapshotMetaText = computed(() => {
  const info = snapshotInfo.value
  if (!info) return ''
  const parts = [
    info.versionName || `v${info.versionId}`,
    `${info.roadCount} 条道路`,
    `${info.polygonCount} 个地块`,
    `${info.pointCount} 个点位`,
  ]
  return parts.join(' · ')
})

watch(previewZoom, async (on) => {
  if (!on) return
  await nextTick()
  const box = previewStage.value
  if (!box) return
  box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2
  box.scrollTop = (box.scrollHeight - box.clientHeight) / 2
})

async function openPreview(): Promise<void> {
  previewOpen.value = true
  if (previewBusy.value) return
  previewError.value = ''
  previewBusy.value = true
  try {
    // 每次打开都读一下快照概要，版本 / 要素数 / 同步时间跟着后端走
    const [info, url] = await Promise.all([
      loadMapSnapshot().catch(() => null),
      previewUrl.value ? Promise.resolve(previewUrl.value) : loadMapPicture(map.output.updatedAt),
    ])
    if (info) snapshotInfo.value = info
    previewUrl.value = url
  } catch (err) {
    previewError.value = err instanceof ApiError ? err.message : '预览图加载失败'
  } finally {
    previewBusy.value = false
  }
}

/** 让后端重新从源系统拉一次资源（含最新截图），再把页面上的底图一起刷新 */
async function resyncMap(): Promise<void> {
  if (previewSyncing.value) return
  previewSyncing.value = true
  previewError.value = ''
  try {
    const info = await syncMapSnapshot()
    snapshotInfo.value = info
    if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
    previewUrl.value = ''
    // 源系统原地覆盖同一张图，缓存键带上「快照号 + 截图文件名」，换图必然重新拉
    previewUrl.value = await loadMapPicture(`${info.id}-${info.pictureName || ''}`)
    ui.toast(
      `已同步 ${info.versionName} · ${info.roadCount} 条道路 · ${info.polygonCount} 个地块 · ${info.pointCount} 个点位`,
    )
    await map.load(true)
    await loadOverview()
  } catch (err) {
    previewError.value = err instanceof ApiError ? err.message : '同步失败，请稍后重试'
  } finally {
    previewSyncing.value = false
  }
}

function closePreview(): void {
  previewOpen.value = false
  previewZoom.value = false
}

onBeforeUnmount(() => {
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
})

const tomorrow = computed(() => tomorrowISO(now.value))
const viewingTomorrow = computed(() => date.value === tomorrow.value)
const spanRange = computed(() => SPANS.find((item) => item.id === span.value))
const periodStart = computed(() =>
  span.value === 'custom' ? rangeStart.value : spanRange.value?.start || '00:00',
)
const periodEnd = computed(() =>
  span.value === 'custom' ? rangeEnd.value : spanRange.value?.end || '24:00',
)
const periodReady = computed(() => toMinutes(periodEnd.value) > toMinutes(periodStart.value))
const periodLabel = computed(() =>
  span.value === 'custom'
    ? `${rangeStart.value}–${rangeEnd.value}`
    : span.value === 'all'
      ? '全天'
      : `${spanRange.value?.label} ${periodStart.value}–${periodEnd.value}`,
)

const roads = computed(() => overview.value?.roads ?? [])
const summary = computed(
  () => overview.value?.summary ?? { total: 0, full: 0, half: 0, conflict: 0 },
)
const colors = computed<Record<string, RoadTone>>(() =>
  Object.fromEntries(roads.value.map((road) => [road.featureId, road.tone])),
)

const roadState = computed(() =>
  roadId.value ? roads.value.find((item) => item.featureId === roadId.value) : undefined,
)

const bubbles = computed<MapBubble[]>(() =>
  roads.value
    .filter((road) => road.applications.length > 0)
    .map((road) => ({
      featureId: road.featureId,
      tone: road.tone,
      lines: road.applications.map((item) => ({
        unit: item.applicantUnit,
        vehicles: item.vehicles ?? [],
        occupy: item.occupyText,
        time: item.time,
        detail: `${item.statusLabel} ${item.contact} ${item.phone}`,
      })),
    })),
)

/** 常态只在地图上留单数角标；点开某条路段才展开那一张气泡 */
const activeBubbles = computed(() =>
  roadId.value ? bubbles.value.filter((item) => item.featureId === roadId.value) : [],
)

const badges = computed(() =>
  bubbles.value.map((bubble) => ({
    featureId: bubble.featureId,
    text: `${bubble.lines.length}单`,
    color: ROAD_HEX[bubble.tone] || '#0F3D91',
  })),
)

const road = computed(() => (roadId.value ? map.feature(roadId.value) : undefined))
const onRoad = computed(() => {
  const state = roadState.value
  if (!state) return []
  return state.applications.map((item) => mapOverviewApplication(item, state, date.value))
})

function toneLabel(tone: RoadTone | undefined): string {
  if (tone === 'full') return '全占'
  if (tone === 'half') return '半占'
  if (tone === 'conflict') return '冲突'
  return '不占道'
}

async function loadOverview(): Promise<void> {
  if (!periodReady.value) return
  const seq = ++requestSeq
  loading.value = true
  loadError.value = ''
  try {
    const data = await fetchOverview({
      date: date.value,
      startTime: periodStart.value,
      endTime: periodEnd.value,
      showConflict: true,
    })
    if (seq !== requestSeq) return
    overview.value = data
    // 冲突提示需要当天其它单据的详情（摘要里没有路段与里程）
    void occupy.ensureDayDetails(date.value)
  } catch (error) {
    if (seq !== requestSeq) return
    overview.value = null
    loadError.value = error instanceof ApiError ? error.message : '总图加载失败'
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

watch([date, periodStart, periodEnd, periodReady], () => {
  void loadOverview()
}, { immediate: true })

function openDetail(id: string): void {
  router.push(`/manager/app/${id}`)
}

/** 第一次点路段只展开气泡，再点同一段（或点气泡）才打开详情弹层 */
function onRoadClick(id: string): void {
  if (roadId.value === id) {
    sheetOpen.value = true
    return
  }
  roadId.value = id
  // 没有占道的路段没有气泡可展开，直接给详情（空态）省一次点击
  const state = roads.value.find((item) => item.featureId === id)
  sheetOpen.value = !state || state.applications.length === 0
}

function openRoadSheet(): void {
  if (roadId.value) sheetOpen.value = true
}

function closeRoad(): void {
  sheetOpen.value = false
  roadId.value = null
}

function openDate(): void {
  const el = dateInput.value
  if (!el) return
  try {
    el.showPicker()
    return
  } catch {
    /* 个别内核要求走原生点击 */
  }
  el.focus()
  el.click()
}

function startCreate(feature: MapFeature): void {
  const type = feature.props.allowHalf === false ? 'FULL' : 'HALF'
  const startTime = periodReady.value ? periodStart.value : '08:00'
  let endTime = periodReady.value ? periodEnd.value : '18:00'
  if (toMinutes(endTime) <= toMinutes(startTime)) endTime = '24:00'
  const manager = auth.profile
  creating.value = {
    applicantUnit: '',
    contact: manager.name,
    phone: manager.phone,
    reason: '',
    purpose: '材料堆放',
    date: date.value,
    endDate: '',
    startTime,
    endTime,
    defaultOccupy: type,
    segments: [makeSegment(feature, type)],
    vehicles: [{ type: '汽车吊', count: 1 }],
    safety: ['交通警示标志', '指挥人员'],
    remark: '',
  }
}

function onDateChange(event: Event): void {
  const value = (event.target as HTMLInputElement).value
  if (value) date.value = value
}

function onRange(startM: number, endM: number): void {
  const value = creating.value
  if (!value?.segments[0]) return
  creating.value = {
    ...value,
    segments: [
      {
        ...value.segments[0],
        startM,
        endM,
        rangeMode: startM === 0 && endM === roadLengthM(road.value) ? 'ALL' : 'CUSTOM',
      },
    ],
  }
}

async function cancelApp(id: string): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await occupy.cancelOccupy(id)
    ui.toast('已取消占道')
    await loadOverview()
  } catch (error) {
    ui.toast(error instanceof ApiError ? error.message : '取消失败')
  } finally {
    busy.value = false
  }
}

async function saveCreate(): Promise<void> {
  const value = creating.value
  if (!value || busy.value) return
  const issue = step1Issue(value) || step2Issue(value, map.features)
  if (issue) {
    ui.toast(issue.message)
    focusField(issue.field)
    return
  }
  busy.value = true
  try {
    await occupy.ensureDayDetails(date.value)
    if (!ask.value && detectFormConflicts(value, occupy.apps).length) {
      ask.value = true
      return
    }
    await occupy.createManager(value)
    occupy.invalidateDays()
    creating.value = null
    ask.value = false
    roadId.value = null
    sheetOpen.value = false
    ui.toast('已补录，总图已更新')
    await loadOverview()
  } catch (error) {
    ui.toast(error instanceof ApiError ? error.message : '补录失败')
  } finally {
    busy.value = false
  }
}

async function share(): Promise<void> {
  const rows = bubbles.value.flatMap((bubble) => {
    const name = map.feature(bubble.featureId)?.name ?? bubble.featureId
    return bubble.lines.map(
      (line) => `${name}  ${line.unit}  ${line.vehicles.join('、') || '无车辆'}  ${line.occupy}  ${line.time}  ${line.detail}`,
    )
  })
  const roadPaths = map.features.flatMap((feature) => {
    if (feature.type !== 'ROAD' || feature.geometry.kind !== 'polyline') return []
    const tone = colors.value[feature.id]
    const color =
      tone === 'full'
        ? ROAD_HEX.full
        : tone === 'half'
          ? ROAD_HEX.half
          : tone === 'conflict'
            ? ROAD_HEX.conflict
            : '#8E9AAB'
    return [
      {
        points: feature.geometry.points,
        color,
        // 与底图绿带等宽（主路 4 / 支路 2.4），分享图和页面/PDF 保持同一口径
        band: roadBandWidth(feature.props?.width),
      },
    ]
  })
  try {
    const result = await shareOverviewPng({
      title: `占道总图 ${formatCnDate(parseISODate(date.value))} ${periodLabel.value}`,
      baseSvg: map.baseContent,
      roads: roadPaths,
      rows: rows.length ? rows : ['这一时段没有占道'],
    })
    if (result === 'saved') ui.toast('已下载总图图片，可以用微信转发')
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return
    ui.toast('分享没有完成')
  }
}
</script>

<template>
  <AppShell title="占道总图" tab="map">
    <div class="seg-tabs" role="tablist" aria-label="查看日期">
      <button
        type="button"
        role="tab"
        :aria-selected="viewingTomorrow"
        :class="viewingTomorrow ? 'on' : ''"
        @click="date = tomorrow"
      >
        明日
      </button>
      <button type="button" :class="viewingTomorrow ? '' : 'on'" @click="openDate">
        {{ viewingTomorrow ? '选择日期' : `${parseISODate(date).getMonth() + 1}月${parseISODate(date).getDate()}日` }}
      </button>
    </div>
    <input
      ref="dateInput"
      class="date-proxy"
      type="date"
      tabindex="-1"
      :value="date"
      aria-label="选择日期"
      @change="onDateChange"
    />

    <div class="seg-tabs times" role="tablist" aria-label="查看时段">
      <button
        v-for="item in SPANS"
        :key="item.id"
        type="button"
        role="tab"
        :aria-selected="span === item.id"
        :class="span === item.id ? 'on' : ''"
        @click="span = item.id"
      >
        {{ item.label }}
      </button>
    </div>

    <div v-if="span === 'custom'" class="time-line">
      <select v-model="rangeStart">
        <option v-for="item in timeOptions(false)" :key="item">{{ item }}</option>
      </select>
      <em>至</em>
      <select v-model="rangeEnd">
        <option
          v-for="item in timeOptions(true).filter((t) => toMinutes(t) > toMinutes(rangeStart))"
          :key="item"
        >
          {{ item }}
        </option>
      </select>
    </div>

    <p class="overview-meta">
      {{ formatCnDate(parseISODate(date)) }} {{ periodLabel }} · <b>{{ summary.total }}</b> 处 · 全占
      {{ summary.full }} · 半占 {{ summary.half }} · 冲突 {{ summary.conflict }}
      <button type="button" class="preview-link" @click="openPreview">源图预览</button>
    </p>
    <p v-if="!periodReady" class="hint warn">结束时间要晚于开始时间</p>
    <p v-else-if="loadError" class="hint warn">
      {{ loadError }}
      <button type="button" class="text-btn linkish" @click="loadOverview">重新加载</button>
    </p>

    <div class="overview-map">
      <SiteMapView
        :color-map="colors"
        :badges="badges"
        :bubbles="activeBubbles"
        bubble-hint="查看详情 ›"
        :selected-ids="roadId ? [roadId] : []"
        show-zoom
        show-legend
        @road-click="onRoadClick"
        @bubble-click="openRoadSheet"
      />

      <!--
        加载提示浮在地图上方，不占文档流。
        原来它是摘要行下面的一行流内文字：出现时把地图整体推下 30px、数据到达后
        再收回去 —— 从底栏切到总图时，末尾正好能看见地图"跳"一下。
      -->
      <p v-if="loading" class="map-hint map-loading" role="status">正在加载总图…</p>
    </div>
    <p v-if="badges.length" class="map-hint">
      角标数字是该路段的占道单数。点路段展开信息，再点气泡查看详情。
    </p>

    <!-- 信息窗标题不再带路名：地图相关的弹窗里一律不出现道路名称 -->
    <BottomSheet
      :open="sheetOpen && Boolean(road) && !creating"
      title="占道详情"
      @close="closeRoad"
    >
      <p class="hint">当前着色 {{ toneLabel(roadState?.tone) }}</p>
      <div v-if="!onRoad.length" class="empty">这一时段没有占道</div>
      <div v-for="app in onRoad" :key="app.id" class="apply-card static">
        <button type="button" class="apply-card-hit" @click="openDetail(app.id)">
          <ApplyFields :app="app" :features="map.features" />
          <span v-if="app.source === 'MANAGER'" class="tag">管理员录入</span>
        </button>
        <div class="action-row">
          <button
            type="button"
            class="btn ghost"
            :disabled="busy"
            @click="router.push(`/manager/edit/${app.id}`)"
          >
            修改占道
          </button>
          <button type="button" class="btn ghost danger" :disabled="busy" @click="cancelApp(app.id)">
            取消占道
          </button>
        </div>
      </div>
      <button v-if="road" type="button" class="btn primary block" @click="startCreate(road)">
        新增占道
      </button>
    </BottomSheet>

    <BottomSheet :open="previewOpen" title="源系统地图预览" @close="closePreview">
      <p v-if="previewBusy" class="hint">正在加载预览图…</p>
      <p v-else-if="previewError" class="hint warn">{{ previewError }}</p>
      <template v-else-if="previewUrl">
        <button
          type="button"
          ref="previewStage"
          class="preview-stage"
          :class="{ 'is-zoomed': previewZoom }"
          :aria-label="previewZoom ? '缩小预览图' : '放大预览图'"
          @click="previewZoom = !previewZoom"
        >
          <img class="map-preview" :src="previewUrl" alt="源系统地图预览截图" />
        </button>
        <p class="hint">
          {{ previewZoom ? '放大后可按住拖动查看细节，再点一下恢复。' : '点图片可放大查看细节。' }}
        </p>
      </template>
      <p v-if="snapshotInfo" class="snapshot-meta">
        <span>{{ snapshotMetaText }}</span>
        <span v-if="syncedAtText">同步于 {{ syncedAtText }}</span>
      </p>
      <p class="hint">
        这是源系统地图编辑器的截图，仅作对照；页面上的着色、气泡与点选仍基于矢量投影，两者视野不完全一致。
      </p>
      <button type="button" class="btn ghost block" :disabled="previewSyncing" @click="resyncMap">
        {{ previewSyncing ? '正在从源系统同步…' : '重新同步地图资源' }}
      </button>
    </BottomSheet>

    <BottomSheet
      :open="Boolean(creating && road)"
      title="新增占道"
      @close="creating = null"
    >
      <template v-if="creating && road">
        <p class="range-text">
          里程 0–{{ roadLengthM(road) }}m · {{ occupyText(creating.defaultOccupy) }}
        </p>
        <DualRange
          v-if="creating.segments[0]"
          :min="0"
          :max="roadLengthM(road)"
          :step="10"
          :start="creating.segments[0].startM"
          :end="creating.segments[0].endM"
          @change="onRange"
        />
        <OccupyForm :value="creating" lock-date date-hint="本单日期不可改" @update:value="creating = $event" />
        <div v-if="ask" class="banner yellow">保存后仍与其他申请冲突。协调会可以再调整。</div>
        <button type="button" class="btn primary block" :disabled="busy" @click="saveCreate">
          {{ busy ? '保存中…' : ask ? '仍然补录' : '保存补录' }}
        </button>
      </template>
    </BottomSheet>

    <template #right>
      <button type="button" class="topbar-btn" @click="share">分享</button>
    </template>
  </AppShell>
</template>
