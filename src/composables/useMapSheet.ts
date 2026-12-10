import { onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'

/**
 * 地图 + 底部信息抽屉：两页共用的一套「仿高德」交互。
 *
 * 「选择占道位置」和「申请详情」用的是同一个抽屉，这里只保留一份，
 * 避免两边各写一遍后动画、档位、吸附速度慢慢跑偏。
 *
 * 高度分配（容器高度 = 地图 + 抽屉）：
 *   - peek：只留抓手和一行标题，地图占满其余空间；
 *   - half：默认，地图与抽屉各约一半；
 *   - tall：抽屉占大头，用来看全部内容。
 *
 * 触发规则：点地图空白 / 缩放 / 平移 → 自动收起到 peek；
 * 抓手可上下拖动，松手按「触底 / 触顶 / 甩动速度 / 最近档」吸附。
 */

export type SheetStop = 'peek' | 'half' | 'tall'

const STOPS: SheetStop[] = ['peek', 'half', 'tall']

/** 收起时的高度：抓手 + 一行标题 */
export const SHEET_PEEK_H = 56
/** 地图至少要留出的高度，抽屉高度上限 = 容器高 - 这个值 */
export const SHEET_MIN_MAP_H = 150

export interface MapSheetOptions {
  /** 初始档位，默认 half */
  initial?: SheetStop
  peekH?: number
  minMapH?: number
  /** half 档占容器高度的比例 */
  halfRatio?: number
  /** tall 档占容器高度的比例 */
  tallRatio?: number
}

export function useMapSheet(workEl: Ref<HTMLElement | null>, options: MapSheetOptions = {}) {
  const peekH = options.peekH ?? SHEET_PEEK_H
  const minMapH = options.minMapH ?? SHEET_MIN_MAP_H
  const halfRatio = options.halfRatio ?? 0.46
  const tallRatio = options.tallRatio ?? 0.72

  /** 抽屉容器（地图 + 抽屉的整体）的当前高度，ResizeObserver 挂在它上面 */
  const workH = ref(0)
  const panelH = ref(0)
  const stop = ref<SheetStop>(options.initial ?? 'half')
  const dragging = ref(false)
  /** 全屏：抽屉让位，地图独占 */
  const full = ref(false)

  function maxPanelH(): number {
    return Math.max(peekH, workH.value - minMapH)
  }

  function heightOf(target: SheetStop): number {
    const max = maxPanelH()
    if (target === 'peek') return Math.min(peekH, max)
    if (target === 'tall') return Math.min(max, Math.round(workH.value * tallRatio))
    return Math.min(max, Math.round(workH.value * halfRatio))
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

  function expand(target: SheetStop = 'half'): void {
    if (full.value || stop.value === target) return
    applyStop(target)
  }

  function toggleFull(): void {
    full.value = !full.value
  }

  /** 容器高度变化（地址栏收起、旋转、全屏切换）后按当前档位重算 */
  function syncWorkHeight(): void {
    workH.value = workEl.value?.clientHeight ?? 0
    if (!workH.value) return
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

  /** 抓手拖动：向下拖收起、向上拖拉高；松手按速度与最近档吸附 */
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
    panelH.value = Math.min(Math.max(next, heightOf('peek')), maxPanelH())
  }

  function onGrabUp(): void {
    if (!drag) return
    const v = drag.v
    drag = null
    dragging.value = false
    const peek = heightOf('peek')
    const max = maxPanelH()
    let target: SheetStop
    // 已经拖到底 / 拖到顶：直接落到对应档，不用管速度
    if (panelH.value <= peek + 24) target = 'peek'
    else if (panelH.value >= max - 24) target = 'tall'
    else {
      const index = STOPS.indexOf(stop.value)
      // 甩得够快就顺着方向跳一档，否则吸附到最近档
      if (v < -420) target = STOPS[Math.min(STOPS.length - 1, index + 1)]
      else if (v > 420) target = STOPS[Math.max(0, index - 1)]
      else {
        target = STOPS.reduce((best, item) =>
          Math.abs(heightOf(item) - panelH.value) < Math.abs(heightOf(best) - panelH.value)
            ? item
            : best,
        )
      }
    }
    applyStop(target)
  }

  /** 点抓手（没拖动）：在收起与半开之间切换 */
  function onGrabClick(): void {
    if (moved) {
      moved = false
      return
    }
    applyStop(stop.value === 'peek' ? 'half' : 'peek')
  }

  return {
    workH,
    panelH,
    stop,
    dragging,
    full,
    applyStop,
    collapse,
    expand,
    toggleFull,
    heightOf,
    maxPanelH,
    syncWorkHeight,
    onGrabDown,
    onGrabMove,
    onGrabUp,
    onGrabClick,
  }
}
