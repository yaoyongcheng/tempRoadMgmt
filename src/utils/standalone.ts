/**
 * 主屏独立运行（PWA 安装态）与设备环境判定
 *
 * 三件事：
 *   1. 认出当前是不是独立窗口 —— 独立窗口没有地址栏、没有下拉刷新，
 *      首屏出错时用户只能杀进程，排障信息要据此展示。
 *   2. 给 <html> 打环境标记（is-standalone / is-ios / is-android），
 *      CSS 用它微调安全区与启动表现。
 *   3. 移除 index.html 的启动骨架：等首帧绘制完成再淡出，避免白闪。
 */
export type DisplayMode = 'standalone' | 'fullscreen' | 'minimal-ui' | 'browser'

const UA = (): string => (typeof navigator === 'undefined' ? '' : navigator.userAgent)

export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false
  const iPadOS = /Macintosh/.test(UA()) && navigator.maxTouchPoints > 1
  return /iPhone|iPad|iPod/.test(UA()) || iPadOS
}

export function isAndroid(): boolean {
  return /Android|HarmonyOS|OpenHarmony/i.test(UA())
}

export function displayMode(): DisplayMode {
  if (typeof window === 'undefined') return 'browser'
  const modes: DisplayMode[] = ['fullscreen', 'standalone', 'minimal-ui']
  for (const mode of modes) {
    if (window.matchMedia(`(display-mode: ${mode})`).matches) return mode
  }
  // iOS 17 及更早在独立窗口里不一定命中 display-mode
  if ((navigator as Navigator & { standalone?: boolean }).standalone) return 'standalone'
  return 'browser'
}

export function isStandalone(): boolean {
  return displayMode() !== 'browser'
}

export function markEnvironment(): void {
  const html = document.documentElement
  html.classList.toggle('is-standalone', isStandalone())
  html.classList.toggle('is-ios', isIOS())
  html.classList.toggle('is-android', isAndroid())
}

/** 启动骨架最小展示时长：太快闪一下反而像故障 */
const BOOT_MIN_VISIBLE = 240

export function hideBootSplash(): void {
  const boot = document.getElementById('boot')
  if (!boot) return
  const elapsed = performance.now()
  window.setTimeout(
    () => {
      boot.classList.add('is-gone')
      window.setTimeout(() => boot.remove(), 320)
    },
    Math.max(0, BOOT_MIN_VISIBLE - elapsed),
  )
}
