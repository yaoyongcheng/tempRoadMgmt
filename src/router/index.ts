import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router'
import type { Role } from '@/types'
import { useAuthStore } from '@/stores/auth'
import { useMapStore } from '@/stores/map'
import { useMetaStore } from '@/stores/meta'
import { updatePageTransition } from '@/utils/pageTransition'
import { isChunkLoadError, recoverFromAssetError, rememberRecoveryTarget } from '@/utils/chunkRecovery'

declare module 'vue-router' {
  interface RouteMeta {
    /** 无需登录 */
    public?: boolean
    /** 可进入的角色（单个或列表）；审批相关页面片区经理与场保部共用 */
    role?: Role | Role[]
    title?: string
    /** 底部标签栏归属 */
    tab?: 'home' | 'work' | 'map' | 'live' | 'mine'
    /**
     * 页面层级，决定转场方向：进入更深一层右滑进入，回到上一层右滑退出。
     * 同层互切才看历史前进/后退（见 utils/pageTransition.ts）。
     * 不能按 path 段数推算：「管理端编辑」与「审批详情」都是三段，但后者才是上一层。
     */
    depth?: number
  }
}

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'login',
    component: () => import('@/views/LoginView.vue'),
    meta: { public: true, title: '登录', depth: 0 },
  },

  // ---------------- 劳务分包 ----------------
  {
    path: '/labor',
    name: 'labor-home',
    component: () => import('@/views/labor/LaborHomeView.vue'),
    meta: { role: 'LABOR', tab: 'home', title: '占道申请', depth: 1 },
  },
  {
    path: '/labor/new',
    name: 'labor-new',
    component: () => import('@/views/labor/LaborWizardView.vue'),
    meta: { role: 'LABOR', title: '新建占道申请', depth: 2 },
  },
  {
    path: '/labor/edit/:id',
    name: 'labor-edit',
    component: () => import('@/views/labor/LaborWizardView.vue'),
    meta: { role: 'LABOR', title: '修改占道申请', depth: 3 },
  },
  {
    path: '/labor/pick',
    name: 'labor-pick',
    component: () => import('@/views/labor/RoadPickView.vue'),
    // depth 4：选段页是「新建 / 修改」表单页的子页，可分别从 depth 2 / 3 进入。
    // 只有比两者都深，返回时 delta 才为负、判定成 pop（右滑退出）；
    // 若与表单页同深度（原来的 2），字符串返回走 push、历史位置 +1，会被误判成前进，
    // 新页从右侧盖上来，选段页的地图控件（z-index 3/4）就压在新页上面。
    meta: { role: 'LABOR', title: '选择占道位置', depth: 4 },
  },
  {
    path: '/labor/app/:id',
    name: 'labor-detail',
    component: () => import('@/views/labor/LaborDetailView.vue'),
    meta: { role: 'LABOR', title: '申请详情', depth: 2 },
  },
  {
    // 实时地图：只回答「此刻哪些路被占」，替代原「现场投诉」。
    // 与占道总图的区别是时间维度（现在 vs 指定日时段）和点位粒度（车辆点 vs 路段汇总）。
    path: '/labor/live',
    name: 'labor-live',
    component: () => import('@/views/LiveMapView.vue'),
    meta: { role: 'LABOR', tab: 'live', title: '实时地图', depth: 1 },
  },

  // ---------------- 项目管理人员 ----------------
  {
    path: '/manager',
    name: 'manager-workbench',
    component: () => import('@/views/manager/WorkbenchView.vue'),
    meta: { role: ['AREA_MANAGER', 'MANAGER'], tab: 'work', title: '占道审批', depth: 1 },
  },
  {
    path: '/manager/app/:id',
    name: 'manager-detail',
    component: () => import('@/views/manager/ManagerDetailView.vue'),
    meta: { role: ['AREA_MANAGER', 'MANAGER'], title: '审批详情', depth: 2 },
  },
  {
    path: '/manager/edit/:id',
    name: 'manager-edit',
    component: () => import('@/views/manager/ManagerEditView.vue'),
    meta: { role: 'MANAGER', title: '编辑本单', depth: 3 },
  },
  {
    // 编辑本单的子页：编辑页只留表单，点「占道位置」整页跳这里选段（与劳务端同一页）。
    // depth 4 比编辑页（3）深，进入是左侧推入、返回是右滑退出。
    path: '/manager/edit/:id/pick',
    name: 'manager-pick',
    component: () => import('@/views/labor/RoadPickView.vue'),
    meta: { role: 'MANAGER', title: '选择占道位置', depth: 4 },
  },
  {
    path: '/manager/conflict/:featureId',
    name: 'manager-conflict',
    component: () => import('@/views/manager/ConflictView.vue'),
    // depth 保持 2：冲突页既能从详情（2）也能从别的入口（2）进入，
    // 页内又会跳到别的申请详情（2）——加深度会把那次前进误判成返回。
    meta: { role: 'MANAGER', title: '冲突对比', depth: 2 },
  },
  {
    // 管理端实时地图：与劳务端同一页面、同一数据口径，只是入口在审批底栏。
    // 片区经理与场保部看到的是同一页、同一口径（GET /api/map/live 对两个角色都开放）。
    path: '/manager/live',
    name: 'manager-live',
    component: () => import('@/views/LiveMapView.vue'),
    meta: { role: ['AREA_MANAGER', 'MANAGER'], tab: 'live', title: '实时地图', depth: 1 },
  },
  {
    path: '/map',
    name: 'overview',
    component: () => import('@/views/manager/OverviewView.vue'),
    // 占道总图同理：片区经理与场保部同权查看，页内写操作（录入/修改/取消/同步）
    // 仍只对场保部开放（后端接口本身也是 RoleManager），页面里按 auth.isManager 收口。
    meta: { role: ['AREA_MANAGER', 'MANAGER'], tab: 'map', title: '占道总图', depth: 1 },
  },

  // ---------------- 公共 ----------------
  {
    path: '/mine',
    name: 'mine',
    component: () => import('@/views/MineView.vue'),
    meta: { tab: 'mine', title: '我的', depth: 1 },
  },
  { path: '/:pathMatch(.*)*', redirect: '/' },
]

export const router = createRouter({
  // hash 模式：静态服务器、主屏独立窗口、内嵌 WebView 刷新都不会 404
  history: createWebHashHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 }),
})

/** 预热最多等这么久：接口慢 / 断网时不能让页面跳转一直卡在路由守卫里 */
const PREHEAT_TIMEOUT = 1500

function waitAtMost(promise: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    let settled = false
    let timer = 0
    const finish = (): void => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      resolve()
    }
    timer = window.setTimeout(finish, ms)
    promise.then(finish, finish)
  })
}

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  // 刷新页面时先校验令牌，避免用过期身份进入页面
  if (!auth.ready) await auth.restore()
  const home = auth.role === 'LABOR' ? '/labor' : '/manager'

  if (to.meta.public) {
    return auth.authed && auth.role ? { path: home, replace: true } : true
  }
  if (!auth.authed || !auth.role) {
    return { path: '/', replace: true }
  }
  const allowed = to.meta.role
    ? Array.isArray(to.meta.role)
      ? to.meta.role
      : [to.meta.role]
    : null
  if (allowed && !allowed.includes(auth.role)) {
    return { path: home, replace: true }
  }
  // 字典与地图是页面基础数据，预热失败也不拦路由，页面各自展示重试入口。
  // 占道总图首屏由 overview-bundle 一次带回 site + meta，不再在这里串行预热两次请求。
  if (to.name !== 'overview') {
    const map = useMapStore()
    const meta = useMetaStore()
    await waitAtMost(Promise.all([map.ensure(), meta.ensure()]), PREHEAT_TIMEOUT)
  }
  return true
})

/**
 * 懒加载路由分包失败（旧页面 / 旧 SW 壳引用已被替换的旧 chunk）时，
 * 清掉旧缓存并整页重载到最新版本，而不是让用户点了按钮毫无反应。
 */
router.onError((error, to) => {
  if (!isChunkLoadError(error)) return
  if (to?.fullPath) rememberRecoveryTarget(to.fullPath)
  recoverFromAssetError()
})

router.afterEach((to, from) => {
  document.title = to.meta.title ? `${to.meta.title} · 占道管理` : '水平交通临时占道综合管理系统'
  // 先定转场方向，再让 RouterView 渲染：两件事同处一次任务，Vue 在微任务里统一绘制
  updatePageTransition(to, from)
})
