/**
 * 移动端页面手势护栏（全局只装一次，入口见 main.ts）
 *
 * 需求口径：
 *   1. 全站禁止长按选中 / 复制页面内容（文本、图片等常见元素）；
 *   2. 整页禁止浏览器层面的双指缩放、双击放大与页面拉伸（包括地图区域），
 *      页面尺寸与视口固定，不被拉伸；
 *   3. 地图容器内保留其自身实现的缩放、双击放大与拖拽，不受页面缩放限制影响；
 *   4. 普通点击、滚动、输入、按钮与表单不受影响。
 *
 * 分三层实现，能用浏览器原生能力的地方不堆 JS：
 *
 * · 浏览器层（CSS，见 app.css）
 *   - 每个元素（`*, *::before, *::after`）都声明 `touch-action: manipulation`：
 *     安卓 Chrome 完全生效；且 touch-action 的有效值只取「触点 → 最近滚动容器」这一段，
 *     只写在 body 上对 .page-scroll / .sheet 这些滚动容器内部无效，必须逐元素落地。
 *   - body 上 `user-select: none` + `-webkit-touch-callout: none`：长按不选中、
 *     不弹「拷贝 / 存储图像」菜单；输入框单独放开，否则无法编辑、无法粘贴。
 *
 * · 兜底层（本文件）
 *   iOS 的坑比想象深，必须逐条兜，且整页（包括地图区域与按钮）一律取消系统缩放：
 *   - **iOS 18 上 `touch-action: manipulation` 根本拦不住双击放大**：WebKit Bug 319664
 *     （2026-07 才修，2026-07 之后的主版本才有）明确指出实现里「只有 `none` 才阻止
 *     double-tap-to-zoom」，与官方文档说法相反；而 `none` 会把原生滚动一起禁掉，
 *     内容区用不了。所以双击只能靠 JS：在**第二下 touchstart** 上 preventDefault。
 *   - 多指 touchstart / touchmove 上 preventDefault（全页，包括地图区域）：
 *     iOS 忽略 viewport 的 user-scalable=no，这是页面捏合的闸；
 *     地图自己的捏合由 SiteMapView 的 touch 监听计算，preventDefault 不影响事件派发。
 *   - 双击放大同样在整页（含按钮、标签页与地图区域）取消：地图自己的双击放大
 *     在 pointerup 里完成，不依赖系统手势；输入类控件保留双击选词。
 *   - WebKit 私有 gesturestart / gesturechange / gestureend 直接拦掉（整页双指放大的入口）。
 *   - 双击兜底：连续两次抬手（<400ms、位移 <30px）时拦掉第二次 touchend，
 *     覆盖「touchstart 拦不住」的个别版本。
 *   - ctrl + 滚轮（触控板捏合）在非地图区域拦掉；地图区域由地图自己处理缩放。
 *   - contextmenu / selectstart / dragstart / dblclick 兜住长按菜单、图片拖拽与双击选中。
 *
 * 地图区域用 `[data-zoom-zone]` 标记（SiteMapView 只在 interactive 时打上），
 * 只用于区分「滚轮/触控板缩放交给地图处理」，页面整体缩放仍禁止。
 */

/** 地图缩放区域标记（SiteMapView 只在 interactive 时打上）；页面整体缩放一律禁止，地图缩放由地图自己接管 */
const ZOOM_ZONE = '[data-zoom-zone]'

/** 双击判定：两次落手/抬手的最大间隔与最大位移 */
const DOUBLE_TAP_MS = 400
const DOUBLE_TAP_SLOP = 30

/** 一次触摸移动超过这个距离就不算「点」，后续不参与双击判定（避免滚动后马上点击被误判） */
const TAP_MOVE_SLOP = 10

/** 当前已安装的卸载函数，避免热更新重复注册 */
let installed: (() => void) | null = null

/** 触点是否落在可交互地图容器内（滚轮/触控板缩放交给地图自己处理） */
function inZoomZone(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(ZOOM_ZONE) !== null
}

/**
 * 输入类控件要保留原生长按 / 双击选词能力：可框选、可粘贴、出现编辑菜单。
 * 这些元素本身是表单，不属于「页面内容」，不在禁止范围内；
 * 输入框字号已在 app.css 统一到 16px 以上，聚焦也不会触发 iOS 自动放大。
 */
function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

/** 粗指针设备（手机 / 平板）：只有这类设备才需要拦 contextmenu，桌面右键留给开发调试 */
function isCoarsePointer(): boolean {
  return window.matchMedia('(pointer: coarse)').matches
}

export function installTouchGuard(): () => void {
  if (installed) return installed

/** 双击状态：tapMoved 表示这一次是滚动或拖拽，不算「点」 */
let tapMoved = false
/** 本次触摸的起手坐标，用来判断有没有拖动 */
let downX = 0
let downY = 0
/** 已判定为「双击第二下」：本次触摸的 start / end 都要 preventDefault，双保险拦掉系统放大 */
let suppressTap = false

/** 上一次「点」的抬手时间与位置：双击判定以抬手到下一次落手的时间为准，更贴近系统节奏 */
let lastEndAt = 0
let lastEndX = 0
let lastEndY = 0

  /**
   * 单指落手 + 多指捏合都走这里。
   *
   * 双击放大的主拦截点在**第二下 touchstart**：iOS 18 的 WebKit 只认
   * `touch-action: none` 阻止 double-tap-to-zoom（Bug 319664），manipulation 拦不住，
   * 而 touchstart 上 preventDefault 是系统唯一会当真的取消信号。
   * 代价是第二下的 click 不再触发 —— 双击本来就不是「点两下按钮」的语义，
   * 只放行输入类控件的双击选词。
   */
  const onTouchStart = (event: TouchEvent): void => {
    // 多指落下就是捏合：整页一律取消默认缩放，包括地图区域 —— 地图自己的捏合由
    // SiteMapView 的 touch 监听按触点计算；preventDefault 只取消系统手势，不阻断事件派发
    if (event.touches.length >= 2) {
      if (event.cancelable) event.preventDefault()
      tapMoved = true
      suppressTap = false
      return
    }

    const touch = event.touches[0]
    if (!touch) return

    const now = Date.now()
    // 上一手是「点」且这一手落在原位附近、间隔够短 → 判定为双击的第二下。
    // 双击判定覆盖整页（包括按钮、标签页与地图区域）：系统双击放大一律拦掉，
    // 地图自己的双击放大在 pointerup 里实现，不依赖系统手势。
    const isSecondTap =
      !tapMoved &&
      lastEndAt > 0 &&
      now - lastEndAt < DOUBLE_TAP_MS &&
      Math.abs(touch.clientX - lastEndX) < DOUBLE_TAP_SLOP &&
      Math.abs(touch.clientY - lastEndY) < DOUBLE_TAP_SLOP

    downX = touch.clientX
    downY = touch.clientY
    tapMoved = false
    suppressTap = false

    if (!isSecondTap) return
    // 输入框双击用于选词/定位光标，保留原生行为；字号已固定 ≥16px，不会触发聚焦放大
    if (isEditable(event.target)) return
    suppressTap = true
    if (event.cancelable) event.preventDefault()
  }

  /**
   * 多指移动再补一道（部分 iOS 要等手指真正移动才判定系统缩放），
   * 同时记录单指是否发生了拖动：滚动后立刻点击不该算双击。
   */
  const onTouchMove = (event: TouchEvent): void => {
    if (event.touches.length >= 2) {
      // 页面整体捏合（含从地图上起手的双指）：取消系统缩放，地图自己的捏合照常在组件内计算
      if (event.cancelable) event.preventDefault()
      tapMoved = true
      suppressTap = false
      return
    }
    const touch = event.touches[0]
    if (!touch) return
    if (
      Math.abs(touch.clientX - downX) > TAP_MOVE_SLOP ||
      Math.abs(touch.clientY - downY) > TAP_MOVE_SLOP
    ) {
      tapMoved = true
    }
  }

  /**
   * 双击兜底：个别 iOS 版本不认 touchstart 的取消信号，但在第二次 touchend 上
   * preventDefault 也能取消双击放大。两条都留着，谁生效算谁。
   */
  const onTouchEnd = (event: TouchEvent): void => {
    // 还有手指在屏上（捏合收尾、三指等）不按双击处理
    if (event.touches.length > 0) return
    const touch = event.changedTouches[0]
    if (!touch) return

    const now = Date.now()
    const isDouble =
      !tapMoved &&
      !isEditable(event.target) &&
      lastEndAt > 0 &&
      now - lastEndAt < DOUBLE_TAP_MS &&
      Math.abs(touch.clientX - lastEndX) < DOUBLE_TAP_SLOP &&
      Math.abs(touch.clientY - lastEndY) < DOUBLE_TAP_SLOP

    // 这次是滚动 / 拖拽：清掉双击计数，避免「滚完马上点」被算成第二下
    if (tapMoved) {
      lastEndAt = 0
      suppressTap = false
      return
    }

    lastEndAt = now
    lastEndX = touch.clientX
    lastEndY = touch.clientY

    if (suppressTap || isDouble) {
      suppressTap = false
      if (event.cancelable) event.preventDefault()
    }
  }

  /** WebKit 私有手势事件：整页双指放大的唯一入口，一律拦掉（地图自己实现缩放，不需要系统这层） */
  const onGesture = (event: Event): void => {
    event.preventDefault()
  }

  /** 触控板双指捏合 = ctrl + wheel；地图自己有滚轮/捏合缩放，放行 */
  const onWheel = (event: WheelEvent): void => {
    if (!event.ctrlKey) return
    if (inZoomZone(event.target)) return
    event.preventDefault()
  }

  /** 安卓长按图片/链接会弹「保存图片、在新标签页打开」，不看 touch-callout */
  const onContextMenu = (event: MouseEvent): void => {
    if (!isCoarsePointer()) return
    if (isEditable(event.target)) return
    event.preventDefault()
  }

  /** 双击（或三击）选中整行文字的兜底：iOS 不支持时无副作用 */
  const onSelectStart = (event: Event): void => {
    if (isEditable(event.target)) return
    event.preventDefault()
  }

  /** 图片、链接不许拖出，避免拖拽残影与「拖动即另存」 */
  const onDragStart = (event: DragEvent): void => {
    if (isEditable(event.target)) return
    event.preventDefault()
  }

  /**
   * 双击事件本身也拦一道。部分 iOS 版本（15+）在 dblclick 上 preventDefault
   * 就能取消缩放，且不依赖触摸时序，成本极低。
   */
  const onDoubleClick = (event: MouseEvent): void => {
    if (isEditable(event.target)) return
    event.preventDefault()
  }

  const nonPassive: AddEventListenerOptions = { capture: true, passive: false }

  document.addEventListener('touchstart', onTouchStart, nonPassive)
  document.addEventListener('touchmove', onTouchMove, nonPassive)
  document.addEventListener('touchend', onTouchEnd, nonPassive)
  document.addEventListener('gesturestart', onGesture, nonPassive)
  document.addEventListener('gesturechange', onGesture, nonPassive)
  document.addEventListener('gestureend', onGesture, nonPassive)
  document.addEventListener('wheel', onWheel, nonPassive)
  document.addEventListener('contextmenu', onContextMenu, true)
  document.addEventListener('selectstart', onSelectStart, true)
  document.addEventListener('dragstart', onDragStart, true)
  document.addEventListener('dblclick', onDoubleClick, true)

  installed = (): void => {
    document.removeEventListener('touchstart', onTouchStart, true)
    document.removeEventListener('touchmove', onTouchMove, true)
    document.removeEventListener('touchend', onTouchEnd, true)
    document.removeEventListener('gesturestart', onGesture, true)
    document.removeEventListener('gesturechange', onGesture, true)
    document.removeEventListener('gestureend', onGesture, true)
    document.removeEventListener('wheel', onWheel, true)
    document.removeEventListener('contextmenu', onContextMenu, true)
    document.removeEventListener('selectstart', onSelectStart, true)
    document.removeEventListener('dragstart', onDragStart, true)
    document.removeEventListener('dblclick', onDoubleClick, true)
    installed = null
  }
  return installed
}
