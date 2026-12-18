/**
 * Service Worker 注册与更新检查
 *
 * vite.config.ts 里设了 `injectRegister: null`，插件的自动注入脚本已停用，
 * 注册完全由这里接管。原因：注入脚本是写死的 register(url, { scope })，
 * 没有回调、无法「回到前台检查更新」、也无法显式声明 updateViaCache。
 *
 * 更新策略（现场用户几乎不会手动刷新）：
 *   · 页面加载后注册，scope 为站点根；
 *   · 每小时 + 每次回到前台，主动 reg.update()；
 *   · 新 SW 接管（controllerchange）后，通知界面「新版本已就绪」；
 *   · 页面在后台时直接刷新，用户看不到；在前台由用户点确认，避免打断填写。
 *
 * 注：开发环境不注册 —— dev 的 SW 会缓存旧外壳，干扰本地调试。
 */

const UPDATE_INTERVAL = 60 * 60 * 1000

type Listener = () => void
const listeners = new Set<Listener>()
let ready = false

/** 订阅「新版本已就绪」，返回取消函数 */
export function onUpdateReady(fn: Listener): () => void {
  listeners.add(fn)
  if (ready) fn()
  return () => listeners.delete(fn)
}

function emit(): void {
  if (ready) return
  ready = true
  listeners.forEach((fn) => fn())
}

/** 用户确认后刷新到新版本 */
export function applyUpdate(): void {
  window.location.reload()
}

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD) {
    /*
     * 开发期不注册 SW，并清掉设备上可能残留的旧开发版 SW / 缓存：
     * 开发服务器重启或依赖重优化后，旧 SW 预缓存的 index.html 仍指向旧模块，
     * 手机主屏书签会一直停在旧壳上，点懒加载页面（如「新建占道申请」）没有反应。
     */
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((reg) => reg.unregister().catch(() => false))))
        .catch(() => undefined)
    }
    if ('caches' in window) {
      void caches
        .keys()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key).catch(() => false))))
        .catch(() => undefined)
    }
    return
  }
  if (!('serviceWorker' in navigator)) return

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        // 已有 controller 时，controllerchange 才代表「换了一版」
        let hadController = Boolean(navigator.serviceWorker.controller)
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (!hadController) {
            hadController = true
            return
          }
          if (document.visibilityState === 'hidden') {
            window.location.reload()
            return
          }
          emit()
        })

        const check = () => reg.update().catch(() => undefined)
        // 启动后立刻检查一次：从主屏书签打开时系统可能很久不刷新缓存，
        // 不主动 update 的话现场设备会一直停留在旧版本（旧版本与新版本表现不一致）。
        check()
        window.setInterval(check, UPDATE_INTERVAL)
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') check()
        })
        // iOS 主屏 PWA 从后台恢复走 pageshow 的情况比 visibilitychange 更稳定，两条都兜住
        window.addEventListener('pageshow', check)
      })
      .catch((error) => {
        console.warn('[pwa] Service Worker 注册失败', error)
      })
  })
}
