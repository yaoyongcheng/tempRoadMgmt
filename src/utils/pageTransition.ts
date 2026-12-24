import { ref } from 'vue'
import type { RouteLocationNormalized } from 'vue-router'

/**
 * 页面转场方向判定
 *
 * 三种转场对应三种语义：
 *   push  前进（列表 → 详情、详情 → 编辑），新页右侧进入；
 *   pop   返回（详情 → 列表、编辑 → 详情），整页右滑退出；
 *   tab   同层互切（底栏四个一级页）或 replace（登录成功、401 回登录页），只做淡入淡出。
 *
 * 主判据是路由表的 `meta.depth`，不是历史位置。原因：本项目大部分返回是
 * `AppShell :back="'/labor'"` 这样的**字符串返回**，内部走 `router.push`，
 * 历史位置只会 +1 —— 按位置判断会把「详情 → 列表」也画成前进。
 * 层级则不受跳转方式影响：回上一层一律右滑退出。
 *
 * 同层之间（如「冲突对比 ↔ 审批详情」互相跳）才退回看 history.state.position
 * （push +1、replace 不变、浏览器后退减少），用来区分这两者。
 *
 * 不做动画的两种情况：
 *   - 冷启动 / 刷新：from 是 START_LOCATION（matched 为空），没有上一屏可衔接，
 *     否则首帧会先淡一下，等于给启动加了一次闪烁；
 *   - 层级相同且位置读不到：退化成淡入淡出，宁可少一点方向感，也不要放一段
 *     方向错误的滑动。
 */

export type PageTransition = 'route-push' | 'route-pop' | 'route-tab' | 'route-none'

export const pageTransition = ref<PageTransition>('route-none')

function readPosition(): number | null {
  const state = window.history.state as { position?: unknown } | null
  return typeof state?.position === 'number' ? state.position : null
}

let lastPosition = readPosition()

function hasTab(route: RouteLocationNormalized): boolean {
  return typeof route.meta.tab === 'string'
}

/** 未标注 depth 的路由退化成 path 段数，避免新页面漏标注时方向完全失效 */
function depthOf(route: RouteLocationNormalized): number {
  if (typeof route.meta.depth === 'number') return route.meta.depth
  return route.path.split('/').filter(Boolean).length
}

export function resolveTransition(
  to: RouteLocationNormalized,
  from: RouteLocationNormalized,
): PageTransition {
  // 首次进入：没有上一屏
  if (!from.matched.length) return 'route-none'
  // 管理台内部切页：侧边导航常驻，直接切换不做整页滑动 / 淡入，避免外壳闪动
  if (to.meta.admin && from.meta.admin) return 'route-none'
  // 一级页之间互切：淡入淡出（滑动会把底栏一起带走）
  if (hasTab(to) && hasTab(from)) return 'route-tab'

  const delta = depthOf(to) - depthOf(from)
  if (delta > 0) return 'route-push'
  if (delta < 0) return 'route-pop'

  const position = readPosition()
  if (position !== null && lastPosition !== null) {
    if (position > lastPosition) return 'route-push'
    if (position < lastPosition) return 'route-pop'
  }
  return 'route-tab'
}

/** 由 router.afterEach 调用：定本次转场类型，并把位置基线推进到当前条目 */
export function updatePageTransition(
  to: RouteLocationNormalized,
  from: RouteLocationNormalized,
): void {
  pageTransition.value = resolveTransition(to, from)
  lastPosition = readPosition()
}
