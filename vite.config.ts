import { fileURLToPath, URL } from 'node:url'
import { defineConfig, type ProxyOptions } from 'vite'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'

/**
 * 水平交通临时占道综合管理系统 · 移动端
 *
 * 构型说明：
 * - 业务数据全部来自后端 `roadOccupyServer`（默认 127.0.0.1:8080）。
 *   前端统一请求同源 `/api`，由 dev / preview 代理转发，手机用局域网 IP 访问也不会有跨域问题。
 * - 路由使用 hash 模式：静态服务器 / 手机主屏 / 内嵌 WebView 都不会因为刷新 404。
 * - PWA：manifest 与 workbox 由插件生成；注册逻辑刻意关闭自动注入，
 *   由 src/utils/pwa.ts 手动接管（可上报更新、可控制刷新时机）。
 */
const API_TARGET = process.env.VITE_API_PROXY || 'http://127.0.0.1:8080'

const stripProxyHeaders: NonNullable<ProxyOptions['configure']> = (proxy) => {
  // 浏览器直连后端会带 Origin，后端的 CORS 白名单只允许固定域名；
  // 这里是同源代理，去掉 Origin 后按普通服务端请求处理，换任何局域网 IP 都不用改后端配置。
  proxy.on('proxyReq', (proxyReq) => {
    proxyReq.removeHeader('origin')
    proxyReq.removeHeader('referer')
  })
}

const apiProxy: Record<string, ProxyOptions> = {
  '/api': {
    target: API_TARGET,
    changeOrigin: true,
    configure: stripProxyHeaders,
  },
  // 地图编辑器静态站点同源代理：管理台桥接页写入编辑器会话后跳转到 /map-editor/map-locator，
  // 与后端 Go 服务中的同路径代理保持一致（生产环境由网关转发到后端）。
  '/map-editor': {
    target: API_TARGET,
    changeOrigin: true,
    configure: stripProxyHeaders,
  },
}

export default defineConfig({
  base: '/',
  plugins: [
    vue(),
    VitePWA({
      // 现场用户不会手动刷新，autoUpdate 让新版本静默接管
      registerType: 'autoUpdate',

      // 图标同时用于 <link rel="icon">，需一并纳入预缓存
      includeAssets: ['favicon-64.png', 'apple-touch-icon.png', 'pwa-152x152.png', 'pwa-167x167.png'],

      /**
       * 关闭自动注入的 registerSW.js。
       * 注入脚本没有回调入口，无法实现「回到前台检查更新」「新版本提示」，
       * 也无法显式声明 updateViaCache。注册全部交给 src/utils/pwa.ts。
       */
      injectRegister: null,

      manifest: {
        id: '/',
        name: '水平交通临时占道综合管理系统',
        short_name: '占道管理',
        description: '水平交通临时占道申请、审批、占道总图与现场投诉 · 移动端',
        lang: 'zh-CN',
        dir: 'ltr',
        start_url: '/?from=homescreen',
        scope: '/',
        display: 'standalone',
        display_override: ['standalone', 'minimal-ui', 'browser'],
        orientation: 'portrait',
        // 与页面顶栏同色，避免 iOS 状态栏出现深色带
        theme_color: '#ffffff',
        // 与 index.html 启动骨架、iOS 启动图同色（云构智策图标品牌深蓝），启动全程不白闪
        background_color: '#0b1a2b',
        categories: ['business', 'productivity'],
        prefer_related_applications: false,
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          // maskable 主体缩进中心 80% 安全区，安卓自适应图标不裁主体
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'apple-touch-icon.png', sizes: '180x180', type: 'image/png', purpose: 'any' },
          { src: 'pwa-152x152.png', sizes: '152x152', type: 'image/png', purpose: 'any' },
          { src: 'pwa-167x167.png', sizes: '167x167', type: 'image/png', purpose: 'any' },
        ],
      },

      workbox: {
        // 预缓存只含应用外壳；图标由 includeAssets 负责
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        // 单页应用导航回退
        navigateFallback: '/index.html',
        // 地图编辑器是独立的历史路由站点（/map-editor/*），不能被管理台 SW 回退成本应用外壳
        navigateFallbackDenylist: [/^\/map-editor(?:\/|$)/],
        // 新 SW 接管后立刻清理旧预缓存，旧 chunk 不会被继续当作外壳返回
        cleanupOutdatedCaches: true,
        skipWaiting: true,
        clientsClaim: true,
        runtimeCaching: [
          {
            // 业务图片（投诉照片、导出图）走运行时缓存
            urlPattern: /\.(?:png|jpg|jpeg|webp)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'occupy-img',
              expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },

      // 开发期不再注册 SW：dev 预缓存的 index.html 与按需编译模块容易对不上，
      // 手机主屏书签会长期停在旧壳上（懒加载页面打不开）。真机验证 PWA 用 preview。
      // 残留的旧开发版 SW 由 src/utils/pwa.ts 在开发环境启动时主动清掉。
      devOptions: { enabled: false },
    }),
  ],

  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },

  build: {
    target: 'es2019',
    chunkSizeWarningLimit: 900,
    // 固定 CSS 目标，避免 @media 被改写成 Media Queries Level 4 的范围语法
    cssTarget: ['chrome87', 'safari14', 'firefox78', 'edge88'],
  },

  server: {
    // 监听所有网卡：手机与同事的电脑可用 http://<本机IP>:5178 访问
    host: '0.0.0.0',
    port: 5178,
    strictPort: true,
    // 允许通过局域网 IP / 自定义域名访问
    allowedHosts: true,
    proxy: apiProxy,
  },

  preview: {
    host: '0.0.0.0',
    port: 4178,
    strictPort: true,
    allowedHosts: true,
    proxy: apiProxy,
  },
})
