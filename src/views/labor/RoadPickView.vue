<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { FormValue, RoadStop, VehicleType } from '@/types'
import { useAuthStore } from '@/stores/auth'
import { useMapStore } from '@/stores/map'
import { useMetaStore } from '@/stores/meta'
import { useOccupyStore } from '@/stores/occupy'
import { useUiStore } from '@/stores/ui'
import { SHEET_PEEK_H, useMapSheet } from '@/composables/useMapSheet'
import { emptyLaborForm, makeSegment, newRoadStop, stopIssue, withStopSummary } from '@/utils/form'
import { roadLengthM } from '@/utils/format'
import { occupyRoadColor, roadPaletteColor, stopTitle } from '@/utils/occupyView'
import { liveDeviceOf } from '@/utils/liveRoads'
import { vehicleLegends } from '@/utils/mapLegends'
import { isStandalone } from '@/utils/standalone'
import {
  defaultOpenStop,
  defaultShiftDate,
  nextDateISO,
  offsetHm,
  offsetOf,
  shiftCycleWindow,
  shiftTimeChoices,
  shiftDateIssue,
  shiftWindowText,
  todayISO,
  windowRangeText,
  windowSpanText,
  windowTimeLabel,
  type TimeChoice,
} from '@/utils/time'
import AppShell from '@/components/shell/AppShell.vue'
import SiteMapView from '@/components/map/SiteMapView.vue'
import CountStepper from '@/components/form/CountStepper.vue'
import TimeWheelPicker from '@/components/ui/TimeWheelPicker.vue'
import DeviceShapeGlyph from '@/components/map/DeviceShapeGlyph.vue'

/**
 * 选择占道位置（劳务端 / 管理端编辑本单）
 *
 * 与设计稿一致：地图上点路添加占道位置，每个位置下可以放多台车，
 * 每台车有自己的类型、数量、全幅/半幅、占道时段和地图点位（可拖动）。
 *
 * 两个入口共用这一个页面，差别只在「草稿放哪」：
 * - 劳务端（`/labor/pick`）：读写 `occupy.draft`，返回新建页 / 一键新建页 / 继续填写页。
 * - 管理端（`/manager/edit/:id/pick`）：读写 `occupy.pickDraft`，返回编辑本单页
 *   （编辑页已不再就地嵌选段地图，点「占道位置」整页跳到这里）。直接深链进来
 *   没有草稿时，退回编辑页由它初始化，避免拿空表单乱选段。
 */
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const map = useMapStore()
const meta = useMetaStore()
const occupy = useOccupyStore()
const ui = useUiStore()

const MAX_SEGMENTS = 8

/** 管理端编辑链路（从「编辑本单」点占道位置进来） */
const managerMode = computed(() => route.name === 'manager-pick')
const managerAppId = computed(() => String(route.params.id || ''))

/**
 * 管理端编辑历史单据：占道时段可能早就过去了，滚轮与默认时段不能再按「当前时刻」过滤，
 * 传一个极早基准当「现在」，窗口内所有格子就都还能选。
 */
const PAST_ALLOWED = new Date(0)

const editingId = computed(() => (managerMode.value ? undefined : occupy.draft?.editingId))
const fallbackForm = (): FormValue =>
  emptyLaborForm(auth.profile, new Date(), { blankIdentity: auth.isGeneralSubcontractor })

const form = computed<FormValue>(() => {
  if (managerMode.value) {
    const pick = occupy.pickDraft
    if (pick && pick.appId === managerAppId.value) return pick.form
    return fallbackForm()
  }
  return occupy.draft?.form ?? fallbackForm()
})
const back = computed(() => {
  if (managerMode.value) return occupy.pickDraft?.back ?? `/manager/edit/${managerAppId.value}`
  return editingId.value ? `/labor/edit/${editingId.value}` : '/labor/new'
})

// 管理端深链 / 刷新后草稿没了（换了单、清了 sessionStorage）：退回编辑页重新带表单进来。
// 编辑页看到 ?pick=1 会在加载完详情后自动再跳回这里，用户视觉上是一次直达。
if (managerMode.value && occupy.pickDraft?.appId !== managerAppId.value) {
  void router.replace(
    managerAppId.value ? `/manager/edit/${managerAppId.value}?pick=1` : '/manager',
  )
}

const activeId = ref<string | null>((form.value.segments ?? [])[0]?.featureId ?? null)
const pending = ref(false)

/* --------------------------- 地图 / 信息面板比例 --------------------------- */

/**
 * 地图 + 下方「占道信息」抽屉：与申请详情 / 审批详情共用 useMapSheet。
 *
 * 抽屉只有两级：open（首屏默认高度，刚好露出「增加占道位置」按钮）与 peek（收起到最底端），
 * 并且是浮层，升降不改变上方地图的高度 / 位置 / 缩放。
 */
const workEl = ref<HTMLElement | null>(null)
const {
  workH,
  workW,
  panelH,
  openH,
  stop: panelStop,
  dragging: panelDragging,
  full: mapFull,
  toggleFull,
  collapse: collapsePanel,
  expand: expandPanel,
  setOpenHeight,
  onGrabDown,
  onGrabMove,
  onGrabUp,
  onGrabClick,
} = useMapSheet(workEl)

/** 底图取景比例（高 / 宽）：与审批详情页同一口径（当前 viewBox 0 0 400 308） */
const mapAspect = computed(() => {
  const parts = map.viewBox.trim().split(/[\s,]+/).map(Number)
  const w = Number.isFinite(parts[2]) && parts[2] > 0 ? parts[2] : 400
  const h = Number.isFinite(parts[3]) && parts[3] > 0 ? parts[3] : 308
  return h / w
})

/**
 * 场保「编辑本单 → 占道位置」且运行在手机浏览器（带地址栏、非主屏独立窗口）时：
 * 初始地图至少保持与审批详情页一致的比例高度（宽度 × 底图高宽比）。
 * 抽屉改为覆盖在地图下缘之上，不再为了不和地图重叠而把地图压矮；
 * 主屏书签 / 独立窗口以及其他进入方式（劳务端选道）维持原布局，避免回归。
 */
const managerBrowserSheet = computed(() => managerMode.value && !isStandalone())
const detailMapH = computed(() => {
  if (!workH.value) return 0
  const fit = workW.value > 0 ? Math.round(workW.value * mapAspect.value) : 0
  return fit > 0 ? Math.min(workH.value, fit) : 0
})

/**
 * 地图窗口高度：默认占满抽屉上方区域（容器高 - 当前抽屉高）；
 * 场保手机浏览器流程下再以审批详情页地图高度为下限（允许抽屉遮挡部分地图），
 * 可用高度本身更大时仍按原逻辑铺到抽屉顶边，不留空隙。
 */
const mapStageH = computed(() => {
  if (!workH.value) return 0
  if (mapFull.value) return workH.value
  const base = Math.max(0, workH.value - panelH.value)
  if (managerBrowserSheet.value) {
    return Math.min(workH.value, Math.max(base, detailMapH.value))
  }
  return base
})

/** 地图内容排版高度：锁定为第一级抽屉时的窗口高度，位置 / 缩放 / 气泡不随抽屉移动 */
const mapLayoutH = computed(() => {
  if (!workH.value) return 0
  if (mapFull.value) return workH.value
  const base = Math.max(0, workH.value - openH.value)
  if (managerBrowserSheet.value) {
    return Math.min(workH.value, Math.max(base, detailMapH.value))
  }
  return base
})

/** 抽屉收到底端时地图窗口的最大高度：长开的多余区域允许用户拖动地图进入 */
const mapPanH = computed(() => {
  if (!workH.value) return 0
  if (mapFull.value) return workH.value
  const base = Math.max(0, workH.value - SHEET_PEEK_H)
  if (managerBrowserSheet.value) {
    return Math.min(workH.value, Math.max(base, mapLayoutH.value))
  }
  return base
})

/**
 * 抽屉压住地图的高度（px）：仅场保手机浏览器流程、且抽屉确实盖到地图下缘时非 0。
 * 传给地图用于把点位气泡排到抽屉上方；图例也同步上移同样的距离，
 * 避免地图尺寸放大后气泡/图例被抽屉挡住（抽屉本身仍可正常覆盖地图下缘）。
 */
const sheetMapInset = computed(() => {
  if (!managerBrowserSheet.value || mapFull.value || !workH.value) return 0
  const visible = Math.max(0, workH.value - panelH.value)
  return Math.max(0, mapStageH.value - visible)
})

/**
 * 实测「刚好露出增加占道位置按钮」所需的面板高度，登记为全局第一级高度：
 * 进入页面的首屏高度 = 该按钮完整可见（底部留 12px 呼吸），同时同步给详情两页。
 */
function fitOpenToAddButton(): void {
  const work = workEl.value
  const scroll = scrollEl.value
  if (!work || !scroll) return
  const panel = work.querySelector<HTMLElement>('.pick-panel')
  const btn = scroll.querySelector<HTMLElement>(':scope > .btn.ghost.block')
  if (!panel || !btn) return
  const pR = panel.getBoundingClientRect()
  const sR = scroll.getBoundingClientRect()
  const bR = btn.getBoundingClientRect()
  const offsetInPanel = sR.top - pR.top
  const buttonBottom = bR.bottom - sR.top + scroll.scrollTop
  setOpenHeight(Math.ceil(offsetInPanel + buttonBottom + 12))
}

/** 车辆类型下拉：以字典最新列表为准；当前行的值若不在列表里（历史单据旧类型）也保留，避免编辑时显示空白 */
function vehicleTypeOptions(current?: string): string[] {
  const list = meta.data.vehicleTypes
  const value = String(current ?? '').trim()
  if (!value || list.includes(value)) return list
  return [...list, value]
}

onMounted(async () => {
  // 管理台新增车辆类型（图例配置）后，重新进入本页即拉取最新字典，无需重启或重新登录
  void meta.load(true)
  // 占道区域道路范围（直接深链进入选段页时 store 可能尚未加载）
  void map.loadDistricts()
  await nextTick()
  fitOpenToAddButton()
  // 字体 / 底图异步就绪后高度可能再变一点，再校一次（只保证按钮不被裁）
  window.setTimeout(() => {
    if (!panelDragging.value) fitOpenToAddButton()
  }, 320)
})

/** 地图交互（点空白 / 缩放 / 平移）：收起面板 */
function onMapAct(): void {
  collapsePanel()
}

/** 点地图选中道路：新增了路段就展开面板，方便接着填车辆 */
function onRoadClick(id: string): void {
  const before = form.value.segments.length
  addRoad(id)
  if (form.value.segments.length > before) expandPanel()
}
/** 地图组件实例：用于「复位」按钮恢复初始视图 */
const mapRef = ref<InstanceType<typeof SiteMapView> | null>(null)
/** 下方卡片的滚动容器与 Tab 横条，联动时把选中项滚进可视区 */
const scrollEl = ref<HTMLElement | null>(null)
const tabBarEl = ref<HTMLElement | null>(null)
/** 车辆行 / Tab 的 DOM 引用：按 id 存，切换时只滚对应那一个 */
const stopEls = new Map<string, HTMLElement>()
const tabEls = new Map<string, HTMLElement>()

/** 复位：把地图的平移/缩放恢复到初始状态 */
function resetMap(): void {
  mapRef.value?.reset()
}

/**
 * 退出全屏时把地图视图复位到初始化状态（x=0 / y=0 / scale=1）。
 *
 * 与申请详情 / 审批详情同一处理：全屏期间缩放/平移后的视图保存在地图组件内部，
 * 退出全屏只改变容器尺寸；若不复位，旧的缩放与偏移会被带回并重新夹取，
 * 表现为原页面地图被意外放大/缩小或位移。等容器尺寸切回后再复位（flush: 'post'），
 * 并用 silent 避免误触发 onMapAct 把下方面板收起。
 */
watch(
  mapFull,
  (full) => {
    if (full) return
    mapRef.value?.reset({ silent: true })
  },
  { flush: 'post' },
)

const segmentIds = computed(() => form.value.segments.map((seg) => seg.featureId))

/* ------------------------------ 占道区域限制 ------------------------------ */

/** 新建申请页选中的占道区域（管理端编辑历史单据 / 旧草稿没有时为空，此时不限制道路） */
const selectedDistrict = computed(
  () => map.districts.find((item) => item.id === form.value.districtId) ?? null,
)
const allowedRoadIds = computed<Set<string> | null>(() =>
  selectedDistrict.value ? new Set(selectedDistrict.value.roadIds) : null,
)
/** 区域外道路（置灰显示）：边界道路同时属于两个区域，在任一所属区域下都是可选的 */
const mutedRoadIds = computed(() => {
  const allowed = allowedRoadIds.value
  if (!allowed) return []
  return map.roads.filter((road) => !allowed.has(road.id)).map((road) => road.id)
})

/** Tab 栏上的按钮总数：每条已选路段一个，等新位置时再多一个占位 */
const tabCount = computed(() => form.value.segments.length + (pending.value ? 1 : 0))

/** 只有一个按钮时 Tab 栏没有可切换的目标（卡片里已带路段名），整栏隐藏；两个及以上才显示 */
const tabBar = computed(() => tabCount.value > 1)

/** 当前查看的路段：activeId 失效时回落到第一段，保证永远有选中项 */
const currentRoadId = computed(() => {
  if (!segmentIds.value.length) return null
  if (activeId.value && segmentIds.value.includes(activeId.value)) return activeId.value
  // 正在等新位置：在选到路之前不选中任何已有路段，面板显示提示而不是旧卡片
  if (pending.value) return null
  return segmentIds.value[0]
})

/** 面板要渲染的路段：始终只有当前这一段 */
const viewingIds = computed(() => {
  if (!currentRoadId.value) return []
  return [currentRoadId.value]
})

/**
 * 当前选中的车辆点位：地图上画高亮环，卡片里高亮对应那台车。
 * 点位 → 卡片联动靠它做唯一事实来源，两处同时切、不会一闪一闪。
 */
const activeStopId = ref<string | null>(null)

/** 点位所属路段：点位被删、数据不同步时返回 null，调用方走兜底而不是瞎切 */
function ownerSegment(stopId: string) {
  return (
    form.value.segments.find((seg) => (seg.stops ?? []).some((stop) => stop.id === stopId)) ?? null
  )
}

/** 传给地图的选中点：点位已被移除时立刻失效，不留下「孤点」高亮 */
const activeMarkerId = computed(() =>
  activeStopId.value && ownerSegment(activeStopId.value) ? activeStopId.value : '',
)

/**
 * 地图上按下/拖动某个点位 → 卡片切到该点所属的路段和车辆。
 *
 * 只在「按下」和「首次落到新点位」时切一次，随后的 pointermove 只更新里程，
 * 卡片不会随着手指来回跳；点位已不在任何路段里（无匹配数据）时清高亮、卡片保持原样。
 */
function focusStop(stopId: string): void {
  const owner = ownerSegment(stopId)
  if (!owner) {
    activeStopId.value = null
    return
  }
  if (pending.value || activeId.value !== owner.featureId) selectRoad(owner.featureId)
  activeStopId.value = stopId
}

/** 把元素滚进容器可视区（只动指定方向的 scrollTop/scrollLeft，不带着整页一起滚） */
function revealIn(
  container: HTMLElement | null,
  el: HTMLElement | undefined,
  axis: 'x' | 'y',
): void {
  if (!container || !el) return
  const c = container.getBoundingClientRect()
  const r = el.getBoundingClientRect()
  const pad = 8
  if (axis === 'y') {
    if (r.top < c.top + pad) container.scrollTop -= c.top + pad - r.top
    else if (r.bottom > c.bottom - pad) container.scrollTop += r.bottom - (c.bottom - pad)
  } else if (r.left < c.left + pad) {
    container.scrollLeft -= c.left + pad - r.left
  } else if (r.right > c.right - pad) {
    container.scrollLeft += r.right - (c.right - pad)
  }
}

function setStopEl(id: string, el: unknown): void {
  if (el instanceof HTMLElement) stopEls.set(id, el)
  else stopEls.delete(id)
}

function setTabEl(id: string, el: unknown): void {
  if (el instanceof HTMLElement) tabEls.set(id, el)
  else tabEls.delete(id)
}

// 选中点变化（含地图拖动、Tab 切换）后把对应的车辆行与 Tab 滚进可视区
watch([activeStopId, currentRoadId], async ([stopId, roadId]) => {
  await nextTick()
  if (stopId) revealIn(scrollEl.value, stopEls.get(stopId), 'y')
  if (roadId) revealIn(tabBarEl.value, tabEls.get(roadId), 'x')
})

/** 路段取色：与列表卡片、详情页汇总同一套调色板（设计稿 roadPaletteColor） */
function colorOf(featureId: string): string {
  const index = form.value.segments.findIndex((seg) => seg.featureId === featureId)
  return roadPaletteColor(Math.max(0, index))
}

/**
 * 路段当前占道幅别：同一路段有多台车时只要有一台全幅就按全幅算，
 * 否则为半幅；没有车辆行时退回路段自身记录的幅别。
 */
function occupyToneOf(seg: FormValue['segments'][number]): 'FULL' | 'HALF' {
  const stops = seg.stops ?? []
  if (stops.some((stop) => stop.occupyType === 'FULL')) return 'FULL'
  if (stops.length) return 'HALF'
  return seg.occupyType === 'FULL' ? 'FULL' : 'HALF'
}

/**
 * 地图上已打点路段的颜色：随路段上车辆的「全幅 / 半幅」动态变化，
 * 色值直接取实时地图「仅显示道路」图例口径（全幅红 #E23B3B / 半幅黄 #F0B429）。
 * 与审批详情地图保持同一路段口径：选中的占道路段整条高亮，不按 CUSTOM 子区间截断
 * （否则详情显示整条路、点「占道位置」进来地图却只剩中间一段）。
 */
const slices = computed(() =>
  form.value.segments.map((seg) => {
    const feature = map.feature(seg.featureId)
    return {
      featureId: seg.featureId,
      startM: 0,
      endM: feature ? roadLengthM(feature) : seg.endM,
      color: occupyRoadColor(occupyToneOf(seg)),
    }
  }),
)

/**
 * 车辆点位：按车型画形状（与实时地图一致）。
 * 可拖动范围 = 地图上高亮的整条占道路段（红色路段），不再被 CUSTOM 子区间截短。
 */
const markers = computed(() =>
  form.value.segments.flatMap((seg) => {
    const feature = map.feature(seg.featureId)
    const length = feature ? roadLengthM(feature) : seg.endM
    const lo = 0
    const hi = Math.max(0, length)
    return (seg.stops ?? []).map((stop) => {
      const device = liveDeviceOf(stop.type)
      return {
        id: stop.id,
        featureId: seg.featureId,
        atM: Math.min(Math.max(stop.atM, lo), hi),
        minM: lo,
        maxM: hi,
        color: device.color,
        shape: device.shape,
      }
    })
  }),
)

/* ------------------------------ 车辆时段 ------------------------------ */

/**
 * 申请时段由新建页先选好：这里不再改日期，只校验它还有效。
 * 新页面会把默认时段（当天所处的周期）在初始化时就写进草稿；万一草稿里没有
 * （比如直接打开选段页），这里用同一个默认周期兜底，而不是把用户退回新建页。
 * 只有「草稿里的周期已经关闭」才退回重选。
 */
function normalizeDate(): void {
  // 管理端编辑的是已存在的单据，日期锁定且往往早已过期（历史单）——
  // 不能按「可选周期」校验，否则一进选段页就被判成已关闭、弹回编辑页
  if (managerMode.value) {
    if (!form.value.date) {
      router.replace(back.value)
      return
    }
    const endDate = nextDateISO(form.value.date)
    if (form.value.endDate !== endDate) set({ endDate })
    return
  }
  if (!form.value.date) {
    const fallback = defaultShiftDate()
    if (!fallback) {
      ui.toast('请先选择申请时段')
      router.replace(back.value)
      return
    }
    set({ date: fallback, endDate: nextDateISO(fallback) })
    return
  }
  const issue = shiftDateIssue(form.value.date)
  if (issue) {
    ui.toast(issue)
    router.replace(back.value)
    return
  }
  const endDate = nextDateISO(form.value.date)
  if (form.value.endDate !== endDate) set({ endDate })
}

onMounted(normalizeDate)

/**
 * 可选时间窗口 = 申请时段「所选日 18:00 → 次日 18:00」。
 * 窗口内每一分钟都可选（允许选择已经过去的时间），但不能越出申请时段。
 */
const timeWindow = computed(() => shiftCycleWindow(form.value.date || todayISO()))

/** 新车辆的默认时段：当前时刻起 → 本周期终点 18:00（管理端历史单据从窗口起点开始） */
function defaultSlot(): { startTime: string; endTime: string } | null {
  return managerMode.value
    ? defaultOpenStop(timeWindow.value, PAST_ALLOWED)
    : defaultOpenStop(timeWindow.value)
}

function stopOf(featureId: string, stopId: string): RoadStop | null {
  const seg = form.value.segments.find((item) => item.featureId === featureId)
  return (seg?.stops ?? []).find((item) => item.id === stopId) ?? null
}

/** 打开滚轮的哪一侧：null 表示没打开 */
const timePicker = ref<{ featureId: string; stopId: string; role: 'start' | 'end' } | null>(null)

const pickedStop = computed(() =>
  timePicker.value ? stopOf(timePicker.value.featureId, timePicker.value.stopId) : null,
)

/**
 * 选择范围（都在「所选日 18:00 ~ 次日 18:00」这个窗口内，小时和分钟都能选）：
 *
 * - 开始时间：窗口内每一分钟（0 ~ endOffset-1，给结束留 1 分钟）；
 * - 结束时间：只从「该车开始时间 + 1 分钟」起，到次日 18:00 止。
 *
 * 不按当前时刻过滤，已过去的时间也可以选；滚轮里仍然只有窗口内、且晚于开始时间的格子。
 */
const pickerChoices = computed<TimeChoice[]>(() => {
  const role = timePicker.value?.role
  const win = timeWindow.value
  if (!role) return []
  if (role === 'start') return shiftTimeChoices(win, 0, win.endOffset - 1)
  const start = pickedStop.value ? offsetOf(pickedStop.value.startTime, 'start', win) : 0
  return shiftTimeChoices(win, Math.min(start + 1, win.endOffset), win.endOffset)
})

const pickerValue = computed(() => {
  const role = timePicker.value?.role
  const stop = pickedStop.value
  if (!role || !stop) return 0
  return offsetOf(role === 'start' ? stop.startTime : stop.endTime, role, timeWindow.value)
})

const pickerTitle = computed(() => (timePicker.value?.role === 'end' ? '结束时间' : '开始时间'))

const pickerHint = computed(() => {
  const choices = pickerChoices.value
  if (!choices.length) return '当前周期已经没有可选的占道时段'
  const first = choices[0].label
  const last = choices[choices.length - 1].label
  if (timePicker.value?.role === 'end') return `可选范围：${first} 至 ${last}，小时和分钟都可选`
  return `可选范围：${first} 至 ${last}，小时和分钟都可选`
})

function openTimePicker(featureId: string, stopId: string, role: 'start' | 'end'): void {
  timePicker.value = { featureId, stopId, role }
}

/**
 * 滚轮给出的都是合法格子：直接写回。
 *
 * 开始时间可选整个窗口；如果选到了当前结束时间（或之后），结束时间自动顺延到
 * 开始后 30 分钟（贴着次日 18:00 时收在窗口末端），保证结束永远晚于开始。
 * 结束时间的滚轮里只有「开始之后」的格子，所以只管写回，不需要再调整开始。
 */
function applyPickedTime(choice: TimeChoice): void {
  const target = timePicker.value
  const stop = pickedStop.value
  if (!target) return
  if (target.role === 'start') {
    const win = timeWindow.value
    const end = stop ? offsetOf(stop.endTime, 'end', win) : win.endOffset
    const endTime =
      end > choice.offset
        ? stop!.endTime
        : offsetHm(Math.min(win.endOffset, choice.offset + 30), win)
    patchStop(target.featureId, target.stopId, { startTime: choice.value, endTime })
  } else {
    patchStop(target.featureId, target.stopId, { endTime: choice.value })
  }
  timePicker.value = null
}

/** 卡片上展示的时段：12月9日 18:00 */
function timeLabelOf(hm: string, role: 'start' | 'end'): string {
  return windowTimeLabel(timeWindow.value, hm, role)
}

/**
 * 存量数据（改过申请时段、旧单据）可能落在窗口外：
 * 进来时按「申请时段范围内」夹回窗口内，过去的时间不再被调整。
 */
function normalizeStopTimes(): void {
  if (!form.value.date) return
  // 管理端编辑历史单据：这些时间已经生效、不允许被"当前可选范围"改掉
  if (managerMode.value) return
  const win = timeWindow.value
  for (const seg of form.value.segments) {
    for (const stop of seg.stops ?? []) {
      const start = offsetOf(stop.startTime, 'start', win)
      const end = offsetOf(stop.endTime, 'end', win)
      // 开始时间只保证落在申请时段窗口内（含已经过去的时间）
      const nextStart = Math.max(0, Math.min(start, win.endOffset - 1))
      // 结束时间早于开始或越出窗口：改成本周期终点 18:00
      const nextEnd =
        end > nextStart && end <= win.endOffset ? end : win.endOffset
      if (nextStart === start && nextEnd === end) continue
      patchStop(seg.featureId, stop.id, {
        startTime: offsetHm(nextStart, win),
        endTime: offsetHm(nextEnd, win),
      })
    }
  }
}

onMounted(normalizeStopTimes)

/**
 * 占道日期变了（在新建页改「占道时段段」）：时间窗口整体平移，
 * 已有车辆的时段要按新窗口重新夹一遍，保证仍然落在申请时间段内。
 */
watch(
  () => form.value.date,
  () => normalizeStopTimes(),
)

/**
 * 点位气泡：只在全屏时展示，避免小窗里挤满卡片。
 * 文案与设计稿一致：`天泵 · 1辆 · 半幅` + `12月9日 18:00–12月10日 18:00`。
 */
/**
 * 地图气泡：与详情页同一套口径（「汽车吊 · 1 辆 · 半幅」+ 起止时间），
 * 位置与避让仍由地图组件按点位屏幕坐标现算，拖动点位时实时跟随。
 * 不再只在全屏时才出气泡 —— 设计稿里选段页一进来就能看到车辆点位的气泡。
 */
const pointBubbles = computed(() =>
  form.value.segments.flatMap((seg) =>
    (seg.stops ?? []).map((stop) => ({
      id: stop.id,
      color: liveDeviceOf(stop.type).color,
      title: stopTitle(stop),
      subtitle: windowRangeText(timeWindow.value, stop.startTime, stop.endTime),
    })),
  ),
)

/** 图例：读取 /api/meta 启用中的车辆图例配置（名称 / 形状 / 颜色），未配置时使用内置兜底 */
const vehicleLegend = computed(() => vehicleLegends())

/**
 * 占道信息汇总：只列已经有车辆的路段，每台车一行
 * （类型 + 全/半幅 + 数量 + 自己的占道时段）。与卡片同一份数据，不会两边不一致。
 */
const summaryRows = computed(() =>
  form.value.segments
    .filter((seg) => (seg.stops ?? []).length)
    .map((seg) => ({
      featureId: seg.featureId,
      name: map.feature(seg.featureId)?.name ?? seg.featureId,
      stops: (seg.stops ?? []).map((stop) => ({
        id: stop.id,
        type: stop.type,
        count: stop.count,
        occupyType: stop.occupyType,
        timeText: windowSpanText(timeWindow.value, stop.startTime, stop.endTime),
      })),
    })),
)

function setForm(next: FormValue): void {
  if (managerMode.value) {
    occupy.setPickDraft({ appId: managerAppId.value, back: back.value, form: next })
    return
  }
  occupy.setDraft({ editingId: editingId.value, form: next })
}

function set(patch: Partial<FormValue>): void {
  setForm({ ...form.value, ...patch })
}

/* ------------------------------ 路段 ------------------------------ */

/** 选中某条已选路段：解除「等新位置」状态，避免确定时被判成没选完 */
function selectRoad(id: string): void {
  activeId.value = id
  pending.value = false
  // 手动切 Tab 时，上一个路段选中的车辆不再高亮，避免出现「卡片是 A 路、高亮在 B 路」
  if (activeStopId.value && ownerSegment(activeStopId.value)?.featureId !== id) {
    activeStopId.value = null
  }
}

/** 选中「新占道位置」：等待在地图上点一条新路 */
function selectPending(): void {
  activeId.value = null
  pending.value = true
  activeStopId.value = null
}

function addRoad(id: string): void {
  const feature = map.feature(id)
  if (!feature || feature.type !== 'ROAD') return
  // 选了占道区域后，只允许选择该区域范围内的道路；交界道路在所属区域内可选
  if (selectedDistrict.value && allowedRoadIds.value && !allowedRoadIds.value.has(id)) {
    ui.toast(`「${feature.name || id}」不在占道区域「${selectedDistrict.value.name}」内，不可选择`)
    return
  }
  const existing = form.value.segments.find((seg) => seg.featureId === id)
  if (existing) {
    activeId.value = id
    if (pending.value) ui.toast('这条路已经添加，请再点一条新道路')
    return
  }
  if (form.value.segments.length > 0 && !pending.value) {
    ui.toast('请先点击增加占道位置')
    return
  }
  if (form.value.segments.length >= MAX_SEGMENTS) {
    ui.toast(`一条申请最多 ${MAX_SEGMENTS} 条道路`)
    return
  }
  const type = feature.props.allowHalf === false ? 'FULL' : 'HALF'
  const slot = defaultSlot()
  if (!slot) {
    ui.toast('当前周期已经没有可选的占道时段')
    return
  }
  const segment = makeSegment(feature, type)
  segment.stops = [newRoadStop(roadLengthM(feature), 0, slot.startTime, slot.endTime, type)]
  set({
    segments: [...form.value.segments, segment],
    defaultOccupy: form.value.defaultOccupy || type,
  })
  pending.value = false
  activeId.value = id
  // 新路段自带的第一个点位直接进入选中态，地图高亮和卡片里的「当前」标签立刻对上
  activeStopId.value = segment.stops[0]?.id ?? null
}

function askAdd(): void {
  if (form.value.segments.length >= MAX_SEGMENTS) {
    ui.toast(`一条申请最多 ${MAX_SEGMENTS} 条道路`)
    return
  }
  if (pending.value) {
    ui.toast('请在地图上选择一条新道路')
    activeId.value = null
    return
  }
  pending.value = true
  activeId.value = null
}

function removeSegment(featureId: string): void {
  // 先判断当前选中点是否落在这条要被删的路段上，删完再判就查不到了
  const activeGone = activeStopId.value
    ? ownerSegment(activeStopId.value)?.featureId === featureId
    : false
  const rest = form.value.segments.filter((seg) => seg.featureId !== featureId)
  set({ segments: rest, defaultOccupy: rest[0]?.occupyType ?? form.value.defaultOccupy })
  if (activeGone) activeStopId.value = null
  if (!rest.length) {
    activeId.value = null
    return
  }
  activeId.value = rest.some((seg) => seg.featureId === activeId.value) ? activeId.value : rest[0].featureId
}

function updateSegment(featureId: string, stops: RoadStop[]): void {
  set({
    segments: form.value.segments.map((seg) => (seg.featureId === featureId ? { ...seg, stops } : seg)),
  })
}

/* ------------------------------ 车辆 ------------------------------ */

function addStop(featureId: string): void {
  const seg = form.value.segments.find((item) => item.featureId === featureId)
  if (!seg) return
  const feature = map.feature(featureId)
  const length = feature ? roadLengthM(feature) : seg.endM
  // 新车辆默认落在整条占道路段的中段点位（与地图高亮的红色路段同范围）
  const lo = 0
  const hi = Math.max(0, length)
  const stops = seg.stops ?? []
  const type = feature?.props.allowHalf === false ? 'FULL' : 'HALF'
  const slot = defaultSlot()
  if (!slot) {
    ui.toast('当前周期已经没有可选的占道时段')
    return
  }
  const stop = newRoadStop(hi - lo, stops.length, slot.startTime, slot.endTime, type)
  stop.atM = Math.round(lo + stop.atM)
  updateSegment(featureId, [...stops, stop])
  // 新加的车默认就是「当前点位」：地图上直接圈出来，卡片滚到它的行
  activeStopId.value = stop.id
}

function patchStop(featureId: string, stopId: string, patch: Partial<RoadStop>): void {
  const seg = form.value.segments.find((item) => item.featureId === featureId)
  if (!seg) return
  updateSegment(featureId, (seg.stops ?? []).map((stop) => (stop.id === stopId ? { ...stop, ...patch } : stop)))
}

function removeStop(featureId: string, stopId: string): void {
  const seg = form.value.segments.find((item) => item.featureId === featureId)
  if (!seg) return
  const rest = (seg.stops ?? []).filter((stop) => stop.id !== stopId)
  updateSegment(featureId, rest)
  // 删的正是当前选中的那台车：顺延到同路段下一台，没有车就清掉高亮
  if (activeStopId.value === stopId) activeStopId.value = rest[0]?.id ?? null
}

function onMarkerMove(markerId: string, atM: number): void {
  const seg = form.value.segments.find((item) => (item.stops ?? []).some((stop) => stop.id === markerId))
  if (!seg) return
  // 兜底联动：拖动开始的事件偶尔会丢（合成事件/低端机），落点换了点位就补一次切换
  if (activeStopId.value !== markerId) focusStop(markerId)
  patchStop(seg.featureId, markerId, { atM })
}

function toggleOccupy(seg: FormValue['segments'][number], stop: RoadStop, type: 'FULL' | 'HALF'): void {
  const feature = map.feature(seg.featureId)
  if (type === 'HALF' && feature?.props.allowHalf === false) return
  patchStop(seg.featureId, stop.id, { occupyType: type })
  const merged = (seg.stops ?? []).map((item) => (item.id === stop.id ? { ...item, occupyType: type } : item))
  const occupyType = merged.some((item) => item.occupyType === 'FULL') ? 'FULL' : 'HALF'
  set({
    segments: form.value.segments.map((item) =>
      item.featureId === seg.featureId ? { ...item, occupyType, stops: merged } : item,
    ),
    defaultOccupy: occupyType,
  })
}

/* ------------------------------ 提交 ------------------------------ */

function confirm(): void {
  if (pending.value) {
    ui.toast('还有一个占道位置没选道路')
    activeId.value = null
    return
  }
  if (!form.value.segments.length) {
    ui.toast('请在地图上选择要占的道路')
    return
  }
  if (selectedDistrict.value && allowedRoadIds.value) {
    const outside = form.value.segments.filter((seg) => !allowedRoadIds.value?.has(seg.featureId))
    if (outside.length) {
      ui.toast(`有 ${outside.length} 条道路不在占道区域「${selectedDistrict.value.name}」内，请先移除`)
      return
    }
  }
  const issue = stopIssue(form.value)
  if (issue) {
    ui.toast(issue.message)
    return
  }
  // 回新建页之前把车辆汇总写回单据：占道时段 = 最早开始 ~ 最晚结束，
  // 占道类型/车辆设备同步刷新，返回后「占道时段」一行即为这份汇总
  setForm(withStopSummary(form.value))
  leaveToBack()
}

/**
 * 回到上一页表单。
 *
 * - 管理端（编辑本单 → 选段）：与「返回」按钮同一套语义 —— 固定回到编辑页本身，
 *   用 replace 不叠历史，编辑页再从详情来、回详情去，不会在页面之间来回打转。
 * - 劳务端：上一页正好是新建 / 修改页时走 `router.back()`（就地还原页面），
 *   只有直接从别处落进来时才 push。
 */
function leaveToBack(): void {
  if (managerMode.value) {
    void router.replace(back.value)
    return
  }
  const prev = (router.options.history.state as { back?: string | null } | undefined)?.back || ''
  const prevHash = prev.includes('#') ? prev.slice(prev.indexOf('#')) : ''
  if (prevHash && prevHash === `#${back.value}`) {
    router.back()
    return
  }
  router.push(back.value)
}
</script>

<template>
  <AppShell title="选择占道位置" :back="back" :back-fixed="managerMode" flush bare>
    <div ref="workEl" :class="mapFull ? 'pick-work is-full' : 'pick-work'">
      <div
        class="map-stage"
        :class="{ 'is-dragging': panelDragging }"
        :style="mapStageH ? { height: mapStageH + 'px' } : undefined"
      >
        <button type="button" class="map-full map-top-btn" @click="resetMap">复位</button>
        <button type="button" class="map-full" :aria-pressed="mapFull" @click="toggleFull">
          {{ mapFull ? '退出全屏' : '全屏' }}
        </button>
        <SiteMapView
          ref="mapRef"
          :selected-ids="form.segments.map((seg) => seg.featureId)"
          :primary-ids="viewingIds"
          :muted-ids="mutedRoadIds"
          :slices="slices"
          :markers="markers"
          :point-bubbles="pointBubbles"
          :active-marker-id="activeMarkerId"
          :layout-height="mapLayoutH"
          :pan-height="mapPanH"
          :tap-locked="mapFull"
          :bottom-inset="sheetMapInset"
          :show-reset="false"
          @road-click="onRoadClick"
          @bubble-click="onMapAct"
          @user-act="onMapAct"
          @marker-move="onMarkerMove"
          @marker-pick="focusStop"
        />
        <div
          class="vehicle-legend map-legend device-legend"
          :style="sheetMapInset ? { bottom: sheetMapInset + 8 + 'px' } : undefined"
        >
          <span v-for="item in vehicleLegend" :key="item.id ?? item.vehicleType">
            <DeviceShapeGlyph :shape="item.shape" :color="item.color" />
            {{ item.name }}
          </span>
        </div>
      </div>

      <div
        v-if="!mapFull"
        :class="['pick-panel', { 'is-dragging': panelDragging, 'is-peek': panelStop === 'peek' }]"
        :style="{ height: panelH ? panelH + 'px' : undefined }"
      >
        <!-- 抓手：拖动调整地图与面板比例，点一下在收起 / 半开之间切换 -->
        <div
          class="pick-grab"
          role="button"
          tabindex="0"
          :aria-label="panelStop === 'peek' ? '上拉查看占道信息' : '下滑收起占道信息'"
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
          <b>占道信息</b>
          <em>{{ panelStop === 'peek' ? '上拉查看' : '下滑收起' }}</em>
        </div>

        <div v-if="selectedDistrict" class="pick-district-bar" :style="{ '--district-color': selectedDistrict.color }">
          <i aria-hidden="true"></i>
          <span>占道区域：<b>{{ selectedDistrict.name }}</b></span>
          <em>仅可选 {{ selectedDistrict.name }} 内路段（跨片区道路已分段）</em>
        </div>

        <div v-if="tabBar" ref="tabBarEl" class="location-pin">
          <button
            v-for="seg in form.segments"
            :key="seg.featureId"
            :ref="(el) => setTabEl(seg.featureId, el)"
            type="button"
            :class="currentRoadId === seg.featureId ? 'on' : ''"
            :style="{ '--road': colorOf(seg.featureId) }"
            @click="selectRoad(seg.featureId)"
          >
            {{ map.feature(seg.featureId)?.name ?? seg.featureId }}
          </button>
          <button v-if="pending" type="button" :class="currentRoadId ? '' : 'on'" @click="selectPending">
            新占道位置
          </button>
        </div>

        <div ref="scrollEl" class="pick-scroll">
          <p v-if="!form.segments.length && !pending" class="empty">请在地图上选择要占的道路</p>
          <p v-else-if="pending && !viewingIds.length" class="empty">请在地图上点选这条新的占道道路</p>

          <section
            v-for="seg in form.segments.filter((item) => viewingIds.includes(item.featureId))"
            :key="seg.featureId"
            class="road-card on"
            :style="{ '--road': colorOf(seg.featureId) }"
          >
            <div class="between">
              <b class="road-name">{{ map.feature(seg.featureId)?.name ?? seg.featureId }}</b>
              <button type="button" class="text-btn" @click="removeSegment(seg.featureId)">移除</button>
            </div>

            <div
              v-for="(stop, index) in seg.stops ?? []"
              :key="stop.id"
              :ref="(el) => setStopEl(stop.id, el)"
              :class="['stop-row', { 'is-active': stop.id === activeStopId }]"
            >
              <div class="stop-row-hd">
                <DeviceShapeGlyph
                  class="stop-type-shape"
                  :shape="liveDeviceOf(stop.type).shape"
                  :color="liveDeviceOf(stop.type).color"
                />
                <b>车辆 {{ index + 1 }}</b>
                <span v-if="stop.id === activeStopId" class="stop-now">当前</span>
                <button type="button" @click="removeStop(seg.featureId, stop.id)">删除</button>
              </div>
              <div class="stop-pair">
                <select
                  class="stop-type"
                  aria-label="车辆类型"
                  :value="stop.type"
                  @change="
                    patchStop(seg.featureId, stop.id, {
                      type: ($event.target as HTMLSelectElement).value as VehicleType,
                    })
                  "
                >
                  <option v-for="name in vehicleTypeOptions(stop.type)" :key="name">{{ name }}</option>
                </select>
                <CountStepper
                  :model-value="stop.count"
                  :label="`车辆 ${index + 1} 数量`"
                  @update:model-value="patchStop(seg.featureId, stop.id, { count: $event })"
                />
                <span>辆</span>
                <div class="stop-occupy">
                  <button
                    type="button"
                    :class="stop.occupyType === 'FULL' ? 'on' : ''"
                    @click="toggleOccupy(seg, stop, 'FULL')"
                  >
                    全幅
                  </button>
                  <button
                    type="button"
                    :class="stop.occupyType === 'HALF' ? 'on' : ''"
                    :disabled="map.feature(seg.featureId)?.props.allowHalf === false"
                    @click="toggleOccupy(seg, stop, 'HALF')"
                  >
                    半幅
                  </button>
                </div>
              </div>
              <div class="stop-time">
                <button
                  type="button"
                  class="time-btn"
                  aria-label="开始时间"
                  @click="openTimePicker(seg.featureId, stop.id, 'start')"
                >
                  {{ timeLabelOf(stop.startTime, 'start') }}
                </button>
                <span>至</span>
                <button
                  type="button"
                  class="time-btn"
                  aria-label="结束时间"
                  @click="openTimePicker(seg.featureId, stop.id, 'end')"
                >
                  {{ timeLabelOf(stop.endTime, 'end') }}
                </button>
              </div>
            </div>

            <button type="button" class="text-btn" @click="addStop(seg.featureId)">+ 添加车辆</button>
          </section>

          <button type="button" class="btn ghost block" @click="askAdd">增加占道位置</button>

          <!-- 占道信息汇总：已选位置 + 每台车的类型/数量/全半幅/占道时段，
               与上方卡片同源（同一份 form.segments），返回新建页后也一致 -->
          <section class="block pick-summary">
            <h3>占道信息汇总</h3>
            <p v-if="form.date" class="summary-period">
              申请时段 {{ shiftWindowText(form.date) }}
            </p>
            <p v-if="!summaryRows.length" class="hint">还没有占道信息</p>
            <div
              v-for="row in summaryRows"
              :key="row.featureId"
              class="point-road"
              :style="{ '--road': colorOf(row.featureId) }"
            >
              <b>{{ row.name }}</b>
              <p v-for="stop in row.stops" :key="stop.id" class="stop-line">
                <b>{{ stop.type || '未选类型' }}</b>
                <span>
                  <em :class="['occupy-tag', stop.occupyType === 'FULL' ? 'full' : 'half']">
                    {{ stop.occupyType === 'FULL' ? '全幅' : '半幅' }}
                  </em>
                  · {{ stop.count }} 辆 · {{ stop.timeText }}
                </span>
              </p>
            </div>
          </section>
        </div>
      </div>
    </div>

    <TimeWheelPicker
      :open="Boolean(timePicker)"
      :title="pickerTitle"
      :hint="pickerHint"
      :choices="pickerChoices"
      :value="pickerValue"
      @close="timePicker = null"
      @confirm="applyPickedTime"
    />

    <template #action>
      <button type="button" class="btn primary" @click="confirm">确定</button>
    </template>
  </AppShell>
</template>
