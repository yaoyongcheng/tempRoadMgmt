import { createApp } from 'vue'
import { createPinia } from 'pinia'

// 顺序不能反：base.css 是设计稿基线，app.css 在其上做移动端修正与项目新增
import '@/styles/base.css'
import '@/styles/app.css'

import App from './App.vue'
import { router } from './router'
import { useAuthStore } from './stores/auth'
import { setUnauthorizedHandler } from './api/http'
import { registerServiceWorker } from './utils/pwa'
import { hideBootSplash, markEnvironment } from './utils/standalone'
import { installTouchGuard } from './utils/touchGuard'

const app = createApp(App)
const pinia = createPinia()
app.use(pinia)
app.use(router)

// 令牌彻底失效时退出登录并回登录页（请求层负责清理本地令牌）
setUnauthorizedHandler(() => {
  const auth = useAuthStore(pinia)
  auth.logoutLocal()
  if (router.currentRoute.value.path !== '/') router.replace('/')
})

app.mount('#app')

// 主屏独立运行 / iOS / 安卓环境标记，供 CSS 与排障使用
markEnvironment()

// 首帧已挂载，移除 index.html 的启动骨架
hideBootSplash()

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
