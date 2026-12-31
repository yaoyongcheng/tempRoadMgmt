import type { LocationQuery, RouteLocationNormalized, RouteLocationNormalizedLoaded } from 'vue-router'

/**
 * PDF 打印的 iOS 能力边界与「Safari 交接」：
 *
 * - iOS 桌面图标（standalone）模式下 WebKit 会静默忽略 window.print()（iframe 里也一样），
 *   网页没有任何 API 能绕过；只能在预览层把「打印」换成「在 Safari 中打开」，
 *   由用户点这个真实链接离开独立 WebView 到 Safari。
 * - Safari 与桌面图标的 localStorage 不共享（需再登录一次），所以交接 URL 会带上
 *   `print=1`：Safari 里登录 / 进入对应详情页后自动打开 PDF 预览并清掉该参数，
 *   用户只需再点一次「打印」即可调起 AirPrint（window.print 必须由用户手势触发）。
 */
const PRINT_PARAM = 'print'

/** iPhone / iPad（含 iPadOS 桌面版 UA 的触屏设备） */
export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  if (/iPad|iPhone|iPod/.test(ua)) return true
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
}

/**
 * 是否从主屏幕图标以独立 Web App（standalone）方式打开。
 *
 * 注意：在 iOS 桌面图标里再打开内嵌浏览器（Safari View Controller / 新窗口）时，
 * `navigator.standalone` 仍可能是 true，但此时 display-mode 是 `browser`；
 * 所以优先看 display-mode，避免把内嵌 Safari 误判成桌面图标而再次跳转、形成“闪一下”。
 */
export function isIosStandalone(): boolean {
  if (!isIosDevice()) return false
  if (typeof window.matchMedia === 'function') {
    if (window.matchMedia('(display-mode: standalone)').matches) return true
    if (window.matchMedia('(display-mode: browser)').matches) return false
  }
  const nav = navigator as Navigator & { standalone?: boolean }
  return nav.standalone === true
}

/**
 * 是否处于从桌面图标 Web App 内打开的 Safari 内嵌浏览器（Safari View Controller）：
 * 此时 `navigator.standalone` 仍为 true，但 display-mode 已是 `browser`。
 */
export function isIosInAppBrowser(): boolean {
  if (!isIosDevice()) return false
  const nav = navigator as Navigator & { standalone?: boolean }
  if (nav.standalone !== true) return false
  return typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: browser)').matches
}

/**
 * 是否刚通过 `?print=1` 深链进入（桌面图标 → Safari 的交接落地）。
 * 普通 Safari 落地后自动尝试 window.print()；若系统仍把页面留在桌面图标容器里，
 * 预览层会直接弹出“手动用 Safari 打开”的指引。
 */
const HANDOFF_KEY = 'hz-occupy-print-handoff'

export function markPrintHandoffLanding(): void {
  try {
    sessionStorage.setItem(HANDOFF_KEY, '1')
  } catch {
    /* 隐私模式禁用存储时忽略 */
  }
}

export function isPrintHandoffLanding(): boolean {
  try {
    return sessionStorage.getItem(HANDOFF_KEY) === '1'
  } catch {
    return false
  }
}

export function clearPrintHandoffLanding(): void {
  try {
    sessionStorage.removeItem(HANDOFF_KEY)
  } catch {
    /* ignore */
  }
}

/**
 * 当前页面需要一并交给 Safari 的查询参数（例如总图正在看的时段 / 班次）：
 * Safari 与桌面图标的会话现场不共享，不带过去就会导出成默认周期的另一张图。
 */
let handoffQuery: Record<string, string> = {}

export function setPrintHandoffQuery(params: Record<string, string> | null): void {
  handoffQuery = params ?? {}
}

/** 当前页面（hash 路由）在 Safari 中打开并带 `print=1` 的地址 */
export function buildSafariPrintHref(): string {
  const { origin, pathname, search, hash } = window.location
  const [routePath, queryPart = ''] = (hash || '#/').split('?')
  const params = new URLSearchParams(queryPart)
  for (const [key, value] of Object.entries(handoffQuery)) {
    if (value) params.set(key, value)
  }
  params.set(PRINT_PARAM, '1')
  return `${origin}${pathname}${search}${routePath}?${params.toString()}`
}

export function hasPrintIntent(route: Pick<RouteLocationNormalized, 'query'>): boolean {
  return route.query[PRINT_PARAM] === '1'
}

/** 读走 print 参数（保留其余查询参数），避免刷新或复制链接时再次自动导出 */
export function clearPrintIntent(route: RouteLocationNormalizedLoaded, replace: (to: { path: string; query: LocationQuery; hash: string }) => unknown): void {
  if (!hasPrintIntent(route)) return
  const query: LocationQuery = { ...route.query }
  delete query[PRINT_PARAM]
  void replace({ path: route.path, query, hash: route.hash })
}
