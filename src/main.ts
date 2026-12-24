import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'

// 顺序不能反：base.css 是设计稿基线，app.css 在其上做移动端修正与项目新增
import '@/styles/base.css'
import '@/styles/app.css'
// 管理员桌面管理台样式（仅 .admin-* 与 .app.is-admin，不影响移动端页面）
import '@/styles/admin.css'

import App from './App.vue'
import { router } from './router'
import { useAuthStore } from './stores/auth'
import { setUnauthorizedHandler } from './api/http'
import { registerServiceWorker } from './utils/pwa'
import { consumeRecoveryTarget, recoverFromAssetError } from './utils/chunkRecovery'
import { hideBootSplash, markEnvironment } from './utils/standalone'
import { installTouchGuard } from './utils/touchGuard'

// 路由与滚动都自己接管：禁止浏览器刷新时恢复旧的文档滚动位置
if ('scrollRestoration' in history) history.scrollRestoration = 'manual'
// iOS 由后台/刷新恢复页面时可能保留旧的文档偏移，页面本身不依赖 window 滚动，直接归零
window.addEventListener('pageshow', () => {
  if (window.scrollX || window.scrollY) window.scrollTo(0, 0)
})

const app = createApp(App)
const pinia = createPinia()
app.use(pinia)
app.use(router)

// 令牌彻底失效时退出登录并回登录页（请求层负责清理本地令牌）
setUnauthorizedHandler(() => {
  const auth = useAuthStore(pinia)
  auth.logoutLocal()
  const current = router.currentRoute.value
  // 管理台有独立登录页：在管理台内失效时回 /admin/login，业务页面仍回移动端登录页
  const target = current.path.startsWith('/admin') ? '/admin/login' : '/'
  if (current.path !== target) router.replace(target)
})

app.mount('#app')

// 主屏独立运行 / iOS / 安卓环境标记，供 CSS 与排障使用
markEnvironment()

// 刷新时守卫要先校验令牌并取基础数据：等首个路由真正渲染到 DOM 后再淡出启动骨架，
// 避免骨架提前消失露出空白底色，造成「页面上移 / 闪一下」的观感。
let splashRevealed = false
function revealBootSplash(): void {
  if (splashRevealed) return
  splashRevealed = true
  hideBootSplash()
}
// Vite 预加载依赖（chunk / CSS）失败时也会抛错：同样按旧版本缓存处理
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  recoverFromAssetError()
})

const recoveryTarget = consumeRecoveryTarget()
const splashFallback = window.setTimeout(revealBootSplash, 4000)
void router
  .isReady()
  .catch(() => undefined)
  .then(async () => {
    if (recoveryTarget && router.currentRoute.value.fullPath !== recoveryTarget) {
      void router.replace(recoveryTarget).catch(() => undefined)
    }
    await nextTick()
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        window.clearTimeout(splashFallback)
        revealBootSplash()
      })
    })
  })

// PWA 离线与更新（开发环境内部会跳过注册）
registerServiceWorker()

// 全站禁长按选中/复制、禁页面缩放（地图区域除外），见 utils/touchGuard.ts
const releaseTouchGuard = installTouchGuard()

// 开发期热更新会重跑入口，避免重复注册全局监听
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    releaseTouchGuard()
  })
}
