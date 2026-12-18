/**
 * 旧页面 / 旧 Service Worker 壳的懒加载分包恢复
 *
 * 现场手机（尤其是主屏书签 PWA）经常长期停留在旧页面：
 *   - 应用重新构建后 chunk 文件名带新 hash，旧页面里的动态 import 仍指向旧文件，
 *     服务器已不存在该文件 → 路由懒加载失败，点「新建占道申请」等按钮没有反应；
 *   - 旧版 Service Worker / Cache Storage 仍缓存旧 index.html，刷新后还是旧页面。
 *
 * 处理方式：遇到分包加载失败时，清掉该来源的 SW 注册与 Cache Storage，
 * 再整页重载拿到最新 index 与 chunk；用 sessionStorage 做节流，避免死循环刷新。
 */

const GUARD_KEY = 'hz-occupy-asset-recovery-v1'
const TARGET_KEY = 'hz-occupy-asset-target-v1'
/** 同一次会话内最短恢复间隔 */
const GUARD_MS = 20_000

function readLast(): number {
  try {
    return Number(sessionStorage.getItem(GUARD_KEY)) || 0
  } catch {
    return 0
  }
}

/** 是否为动态 import / 分包 / CSS 预加载失败（各内核的报错文案不同，统一匹配） */
export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '')
  return /dynamically imported module|Importing a module script failed|Loading chunk|error loading dynamically imported module|Unable to preload CSS|Failed to fetch/i.test(
    message,
  )
}

/** 记住本次要去的路由：重载后由入口补一次 replace */
export function rememberRecoveryTarget(fullPath: string): void {
  try {
    sessionStorage.setItem(TARGET_KEY, fullPath)
  } catch {
    /* 隐私模式忽略 */
  }
}

export function consumeRecoveryTarget(): string {
  try {
    const value = sessionStorage.getItem(TARGET_KEY) || ''
    if (value) sessionStorage.removeItem(TARGET_KEY)
    return value
  } catch {
    return ''
  }
}

/** 清掉旧 SW 注册与所有 Cache Storage（图片缓存会随页面重新生成，不影响业务数据） */
function clearRuntimeCaches(): Promise<void> {
  const tasks: Promise<unknown>[] = []
  if ('serviceWorker' in navigator) {
    tasks.push(
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((reg) => reg.unregister().catch(() => false))))
        .catch(() => undefined),
    )
  }
  if ('caches' in window) {
    tasks.push(
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key).catch(() => false))))
        .catch(() => undefined),
    )
  }
  return Promise.all(tasks).then(() => undefined)
}

/**
 * 恢复一次：清缓存 → 整页重载。
 * 返回 false 表示刚刚已经恢复过（防止资源真缺失时无限刷新）。
 */
export function recoverFromAssetError(): boolean {
  const now = Date.now()
  if (now - readLast() < GUARD_MS) return false
  try {
    sessionStorage.setItem(GUARD_KEY, String(now))
  } catch {
    /* 隐私模式忽略 */
  }

  let finished = false
  const reload = (): void => {
    if (finished) return
    finished = true
    window.location.reload()
  }
  // 正常情况下清理在几十毫秒内完成；极端情况最多等 800ms，不留白屏
  window.setTimeout(reload, 800)
  void clearRuntimeCaches().then(reload, reload)
  return true
}
