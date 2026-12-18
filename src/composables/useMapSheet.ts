import { onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'

/**
 * 地图 + 底部信息抽屉：两页共用的一套「仿高德」交互。
 *
 * 「选择占道位置」「申请详情 / 审批详情」用的是同一个抽屉，这里只保留一份，
 * 避免两边各写一遍后动画、档位、吸附速度慢慢跑偏。
 *
 * 抽屉只保留两级（不再有 tall 半屏以上的第三档）：
 *   - open：进入页面时的默认高度（选择占道位置页正好露出「增加占道位置」按钮），
 *     也是抽屉能拉到的最高位置；
 *   - peek：收起到最底端，只留抓手和一行标题。
 *
 * 关键：抽屉是浮在地图上方的独立层，地图高度/位置/缩放完全不随抽屉升降变化。
 * 拖动抓手只改抽屉自身高度；松手后按「触底 / 触顶 / 最近档 / 甩动速度」吸附回两级。
 */

export type SheetStop = 'peek' | 'open'

/** 收起时的高度：抓手 + 一行标题 */
export const SHEET_PEEK_H = 56
/** 地图至少要留出的高度，抽屉高度上限 = 容器高 - 这个值 */
export const SHEET_MIN_MAP_H = 150

/**
 * 跨页面共享的「第一级高度」（px）。
 * 选段页按「刚好露出增加占道位置按钮」实测一次后写入，
 * 审批详情 / 申请详情进入时直接沿用同一高度，三页抽屉首屏一致。
 */
const OPEN_H_KEY = 'hz-sheet-open-h-v1'

function readSharedOpenH(): number {
  try {
    return Number(sessionStorage.getItem(OPEN_H_KEY)) || 0
  } catch {
    return 0
  }
}

let sharedOpenH = typeof sessionStorage === 'undefined' ? 0 : readSharedOpenH()

export interface MapSheetOptions {
  /** 初始档位，默认 open（第一级） */
  initial?: SheetStop
  peekH?: number
  minMapH?: number
  /** open 档占容器高度的默认比例（未实测到按钮位置时兜底） */
  openRatio?: number
}

export function useMapSheet(workEl: Ref<HTMLElement | null>, options: MapSheetOptions = {}) {
  const peekH = options.peekH ?? SHEET_PEEK_H
  const minMapH = options.minMapH ?? SHEET_MIN_MAP_H
  const openRatio = options.openRatio ?? 0.48

  /** 抽屉容器（地图 + 抽屉的整体）的当前高度，ResizeObserver 挂在它上面 */
  const workH = ref(0)
  /** 容器宽度：详情页地图高度按底图取景比例自适应时要用 */
  const workW = ref(0)
  const panelH = ref(0)
  /** 第一级（open）高度：进入页面时的默认高度，也是面板能拉到的最高位置 */
  const openH = ref(0)
  const stop = ref<SheetStop>(options.initial ?? 'open')
  const dragging = ref(false)
  /** 全屏：抽屉让位，地图独占 */
  const full = ref(false)

  function maxPanelH(): number {
    return Math.max(peekH, workH.value - minMapH)
  }

  function baseOpenH(): number {
    const max = maxPanelH()
    const ratioH = Math.round(workH.value * openRatio)
    // 实测值来自选段页按钮位置；与比例兜底取大，保证按钮一定露出来
    const picked = Math.max(ratioH, sharedOpenH)
    return Math.min(max, Math.max(Math.min(peekH, max), picked))
  }

  function refreshOpenH(): void {
    openH.value = workH.value ? baseOpenH() : 0
  }

  function heightOf(target: SheetStop): number {
    if (target === 'peek') return Math.min(peekH, maxPanelH())
    return openH.value || baseOpenH()
  }

  function applyStop(target: SheetStop): void {
    stop.value = target
    panelH.value = heightOf(target)
  }

  /** 收起（地图让位）：已经在 peek 就不再动，避免反复触发时动画重置 */
  function collapse(): void {
    if (full.value || stop.value === 'peek') return
    applyStop('peek')
  }

  /** 展开回第一级（默认档） */
  function expand(target: SheetStop = 'open'): void {
    if (full.value || stop.value === target) return
    applyStop(target)
  }

  function toggleFull(): void {
    full.value = !full.value
  }

  /**
   * 选段页实测「刚好露出增加占道位置按钮」需要的高度（px）。
   * 同步给详情页共用，并立即校正当前 open 档高度（拖动中不打断手感）。
   */
  function setOpenHeight(px: number): void {
    if (!Number.isFinite(px) || px <= 0) return
    sharedOpenH = Math.round(px)
    try {
      sessionStorage.setItem(OPEN_H_KEY, String(sharedOpenH))
    } catch {
      /* 隐私模式写不进去不影响当前页 */
    }
    if (!workH.value) return
    refreshOpenH()
    if (!dragging.value && stop.value === 'open') panelH.value = openH.value
  }

  /** 容器尺寸变化（地址栏收起、旋转、全屏切换）后按当前档位重算 */
  function syncWorkHeight(): void {
    const el = workEl.value
    workH.value = el?.clientHeight ?? 0
    workW.value = el?.clientWidth ?? 0
    if (!workH.value) return
    refreshOpenH()
    panelH.value = heightOf(stop.value)
  }

  let observer: ResizeObserver | null = null

  /**
   * 挂到容器上并算出第一档高度。
   *
   * 详情页是 `v-if="!app"` 两套壳子：首帧还在「加载中」分支，容器节点要到数据回来才渲染，
   * 组件的 onMounted 早就跑完了 —— 只在这里取一次 workEl 会拿到 null，档位停在 0，
   * 抽屉会被内容撑成一屏还多。所以节点一出现就重新挂一次。
   */
  function attach(el: HTMLElement | null): void {
    observer?.disconnect()
    observer = null
    if (!el) return
    syncWorkHeight()
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(syncWorkHeight)
      observer.observe(el)
    }
  }

  onMounted(() => attach(workEl.value))
  watch(workEl, (el) => attach(el), { flush: 'post' })

  onBeforeUnmount(() => {
    observer?.disconnect()
    observer = null
  })

  /** 抓手拖动：只在 peek 与 open 两级之间走，松手吸附到最近/甩动方向对应档 */
  let drag: { startY: number; startH: number; lastY: number; lastT: number; v: number } | null = null
  let moved = false

  function onGrabDown(event: PointerEvent): void {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const el = event.currentTarget as HTMLElement
    try {
      el.setPointerCapture(event.pointerId)
    } catch {
      /* 个别 WebView 不支持，忽略 */
    }
    drag = {
      startY: event.clientY,
      startH: panelH.value,
      lastY: event.clientY,
      lastT: performance.now(),
      v: 0,
    }
    moved = false
    dragging.value = true
  }

  function onGrabMove(event: PointerEvent): void {
    if (!drag) return
    const dy = event.clientY - drag.startY
    if (Math.abs(dy) > 3) moved = true
    const now = performance.now()
    const dt = Math.max(1, now - drag.lastT)
    // 速度 px/s，向下为正
    drag.v = ((event.clientY - drag.lastY) / dt) * 1000
    drag.lastY = event.clientY
    drag.lastT = now
    const next = drag.startH - dy
    const top = heightOf('open')
    const bottom = heightOf('peek')
    // 两级硬限位：往下不低过收起档、往高不超过第一级
    panelH.value = Math.min(Math.max(next, bottom), Math.max(bottom, top))
  }

  function onGrabUp(): void {
    if (!drag) return
    const v = drag.v
    drag = null
    dragging.value = false
    const peek = heightOf('peek')
    const open = heightOf('open')
    let target: SheetStop
    if (panelH.value <= peek + 24) target = 'peek'
    else if (panelH.value >= open - 24) target = 'open'
    else if (v > 420) target = 'peek'
    else if (v < -420) target = 'open'
    else target = panelH.value - peek < open - panelH.value ? 'peek' : 'open'
    applyStop(target)
  }

  /** 点抓手（没拖动）：在收起与第一级之间切换 */
  function onGrabClick(): void {
    if (moved) {
      moved = false
      return
    }
    applyStop(stop.value === 'peek' ? 'open' : 'peek')
  }

  return {
    workH,
    workW,
    panelH,
    openH,
    stop,
    dragging,
    full,
    applyStop,
    collapse,
    expand,
    toggleFull,
    setOpenHeight,
    heightOf,
    maxPanelH,
    syncWorkHeight,
    onGrabDown,
    onGrabMove,
    onGrabUp,
    onGrabClick,
  }
}
