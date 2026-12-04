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
  if (!import.meta.env.PROD) return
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
        window.setInterval(check, UPDATE_INTERVAL)
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') check()
        })
      })
      .catch((error) => {
        console.warn('[pwa] Service Worker 注册失败', error)
      })
  })
}
