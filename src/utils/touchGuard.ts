/**
 * 移动端页面手势护栏（全局只装一次，入口见 main.ts）
 *
 * 需求口径：
 *   1. 全站禁止长按选中 / 复制页面内容（文本、图片等常见元素）；
 *   2. 除地图页的地图区域外，任何页面都不允许双指缩放、双击缩放及其他放大缩小，
 *      页面尺寸与视口固定，不被拉伸；
 *   3. 地图页只在地图容器内保留原有缩放与拖拽，页面其他区域同样禁止缩放；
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
 *   iOS 的坑比想象深，必须逐条兜：
 *   - **iOS 18 上 `touch-action: manipulation` 根本拦不住双击放大**：WebKit Bug 319664
 *     （2026-07 才修，2026-07 之后的主版本才有）明确指出实现里「只有 `none` 才阻止
 *     double-tap-to-zoom」，与官方文档说法相反；而 `none` 会把原生滚动一起禁掉，
 *     内容区用不了。所以双击只能靠 JS：在**第二下 touchstart** 上 preventDefault。
 *   - 多指 touchstart / touchmove 上 preventDefault（地图区域除外，它自己算捏合）：
 *     iOS 忽略 viewport 的 user-scalable=no，这是捏合的最后一道闸。
 *   - WebKit 私有 gesturestart / gesturechange 直接拦掉（整页双指放大的入口）。
 *   - 双击兜底：连续两次抬手（<400ms、位移 <30px）时拦掉第二次 touchend，
 *     覆盖「touchstart 拦不住」的个别版本；按钮、链接、输入框等可交互元素放行，
 *     否则「连续快速点两下下一步」会丢一次点击。
 *   - ctrl + 滚轮（触控板捏合）在非地图区域拦掉。
 *   - contextmenu / selectstart / dragstart / dblclick 兜住长按菜单、图片拖拽与双击选中。
 *
 * 地图区域用 `[data-zoom-zone]` 标记（SiteMapView 只在 interactive 时打上），
 * 其余元素一律按「禁止缩放」处理。
 */

/** 允许保留缩放手势的容器（仅可交互地图） */
const ZOOM_ZONE = '[data-zoom-zone]'

/** 双击判定：两次落手/抬手的最大间隔与最大位移 */
const DOUBLE_TAP_MS = 400
const DOUBLE_TAP_SLOP = 30

/** 一次触摸移动超过这个距离就不算「点」，后续不参与双击判定（避免滚动后马上点击被误判） */
const TAP_MOVE_SLOP = 10

/** 可交互元素：双击它们属于「连点两下」，不能当手势吃掉 */
const INTERACTIVE = 'button, a, label, input, select, textarea, [role="button"], [contenteditable="true"]'

/** 当前已安装的卸载函数，避免热更新重复注册 */
let installed: (() => void) | null = null

/** 触点是否落在允许缩放的地图容器内 */
function inZoomZone(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(ZOOM_ZONE) !== null
}

/**
 * 输入类控件要保留原生长按能力：可框选、可粘贴、出现编辑菜单。
 * 这些元素本身是表单，不属于「页面内容」，不在禁止范围内。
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

/** 按钮、链接、输入框等：双击它们是连点，不是缩放手势 */
function isInteractive(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(INTERACTIVE) !== null
}

export function installTouchGuard(): () => void {
  if (installed) return installed

  /** 双击状态：上一次落手/抬手的时间与位置；tapMoved 表示这一次是滚动或拖拽，不算「点」 */
  let tapAt = 0
  let tapX = 0
  let tapY = 0
  let tapMoved = false
  /** 本次触摸的起手坐标，用来判断有没有拖动 */
  let downX = 0
  let downY = 0

  /** 上一次抬手的时间与位置，用于 touchend 兜底 */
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
   * 所以只在非可交互元素上拦。
   */
  const onTouchStart = (event: TouchEvent): void => {
    // 多指落下就是捏合：在地图外直接掐掉，Safari 才不会把它升级成页面缩放
    if (event.touches.length >= 2) {
      if (!inZoomZone(event.target)) event.preventDefault()
      tapAt = 0
      tapMoved = true
      return
    }

    const touch = event.touches[0]
    if (!touch) return

    const now = Date.now()
    // 上一手是「点」且这一手落在原位附近、间隔够短 → 判定为双击的第二下
    const isSecondTap =
      !tapMoved &&
      now - tapAt < DOUBLE_TAP_MS &&
      Math.abs(touch.clientX - tapX) < DOUBLE_TAP_SLOP &&
      Math.abs(touch.clientY - tapY) < DOUBLE_TAP_SLOP

    downX = touch.clientX
    downY = touch.clientY
    tapAt = now
    tapX = touch.clientX
    tapY = touch.clientY
    tapMoved = false

    if (!isSecondTap) return
    if (inZoomZone(event.target)) return
    if (isInteractive(event.target)) return
    event.preventDefault()
  }

  /**
   * 多指移动再补一道（部分 iOS 要等手指真正移动才判定系统缩放），
   * 同时记录单指是否发生了拖动：滚动后立刻点击不该算双击。
   */
  const onTouchMove = (event: TouchEvent): void => {
    if (event.touches.length >= 2) {
      if (!inZoomZone(event.target)) event.preventDefault()
      tapMoved = true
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
      now - lastEndAt < DOUBLE_TAP_MS &&
      Math.abs(touch.clientX - lastEndX) < DOUBLE_TAP_SLOP &&
      Math.abs(touch.clientY - lastEndY) < DOUBLE_TAP_SLOP

    lastEndAt = now
    lastEndX = touch.clientX
    lastEndY = touch.clientY

    // 这次是滚动 / 拖拽：清掉双击计数，避免「滚完马上点」被算成第二下
    if (tapMoved) {
      tapAt = 0
      lastEndAt = 0
      return
    }

    if (!isDouble) return
    if (inZoomZone(event.target)) return
    if (isInteractive(event.target)) return
    event.preventDefault()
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
    if (inZoomZone(event.target)) return
    if (isInteractive(event.target)) return
    event.preventDefault()
  }

  const nonPassive: AddEventListenerOptions = { capture: true, passive: false }

  document.addEventListener('touchstart', onTouchStart, nonPassive)
  document.addEventListener('touchmove', onTouchMove, nonPassive)
  document.addEventListener('touchend', onTouchEnd, nonPassive)
  document.addEventListener('gesturestart', onGesture, nonPassive)
  document.addEventListener('gesturechange', onGesture, nonPassive)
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
    document.removeEventListener('wheel', onWheel, true)
    document.removeEventListener('contextmenu', onContextMenu, true)
    document.removeEventListener('selectstart', onSelectStart, true)
    document.removeEventListener('dragstart', onDragStart, true)
    document.removeEventListener('dblclick', onDoubleClick, true)
    installed = null
  }
  return installed
}
