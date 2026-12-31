import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router'
import type { Role } from '@/types'
import { useAuthStore } from '@/stores/auth'
import { useProjectStore } from '@/stores/project'
import { useMapStore } from '@/stores/map'
import { useMetaStore } from '@/stores/meta'
import { firstAdminNavPath } from '@/config/adminMenu'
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
    /** 管理员桌面管理台页面（含独立登录页）：铺满窗口使用独立布局，不预热地图 / 字典，页内切页不滑动 */
    admin?: boolean
    /** 管理台左侧导航激活项（与 config/adminMenu 的 id 对应） */
    adminNav?: 'accounts' | 'permissions' | 'maps' | 'legends' | 'districts' | 'flow'
    /** 管理台顶栏副标题说明 */
    adminSubtitle?: string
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
    // 占道总图：片区经理 / 场保部查看全量审批口径；劳务分包（含通用分包）可进入只读查看
    // 所有待审批 / 预审批 / 已审批单据。页内写操作（一键审批等）只对场保部开放，
    // 仍由页面按 auth.isManager 与后端角色接口双重收口。
    meta: { role: ['LABOR', 'AREA_MANAGER', 'MANAGER'], tab: 'map', title: '占道总图', depth: 1 },
  },

  // ---------------- 管理员桌面管理台（仅超级管理员，电脑端浏览器，独立登录页） ----------------
  {
    path: '/admin/login',
    name: 'admin-login',
    component: () => import('@/views/admin/AdminLoginView.vue'),
    meta: { public: true, admin: true, title: '管理台登录', depth: 2 },
  },
  {
    path: '/admin',
    component: () => import('@/views/admin/AdminShellView.vue'),
    redirect: '/admin/accounts',
    meta: { role: 'SUPER_ADMIN', admin: true },
    children: [
      {
        path: 'accounts',
        name: 'admin-accounts',
        component: () => import('@/views/admin/AdminAccountsView.vue'),
        meta: {
          title: '账号管理',
          adminNav: 'accounts',
          adminSubtitle: '维护平台登录账号，支持查询筛选、新增编辑、启用停用与删除',
        },
      },
      {
        path: 'permissions',
        name: 'admin-permissions',
        component: () => import('@/views/admin/AdminPermissionsView.vue'),
        meta: {
          title: '权限管理',
          adminNav: 'permissions',
          adminSubtitle: '配置内置与自定义角色的权限范围，并在角色之外为账号单独授权',
        },
      },
      {
        path: 'maps',
        name: 'admin-maps',
        component: () => import('@/views/admin/AdminMapsView.vue'),
        meta: {
          title: '地图管理',
          adminNav: 'maps',
          adminSubtitle: '查看地图版本与更新状态，按需同步最新地图资源',
        },
      },
      {
        path: 'legends',
        name: 'admin-legends',
        component: () => import('@/views/admin/AdminLegendsView.vue'),
        meta: {
          title: '图例管理',
          adminNav: 'legends',
          adminSubtitle: '配置移动端占道总图、实时地图、审批详情与导出文件展示的图例样式',
        },
      },
      {
        path: 'districts',
        name: 'admin-districts',
        component: () => import('@/views/admin/AdminDistrictsView.vue'),
        meta: {
          title: '划片区管理',
          adminNav: 'districts',
          adminSubtitle: '在地图上划分道路片区与道路范围，并绑定负责的片区经理账号',
        },
      },
      {
        path: 'flow',
        name: 'admin-flow',
        component: () => import('@/views/admin/AdminFlowView.vue'),
        meta: {
          title: '流程节点管理',
          adminNav: 'flow',
          adminSubtitle: '维护占道申请流程节点，支持扩展节点新增、复制、启停、拖拽排序与状态配置',
        },
      },
    ],
  },
  {
    // 地图编辑器免登录桥接页：不入菜单，由「地图管理」的打开链接在新标签页打开
    path: '/admin/editor-sso',
    name: 'admin-editor-sso',
    component: () => import('@/views/admin/AdminEditorSsoView.vue'),
    meta: { role: 'SUPER_ADMIN', admin: true, hidden: true, title: '地图编辑器', depth: 2 },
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

/** 各角色登录后的默认落地页：管理台专属超级管理员只进管理台 */
function homeOf(role: Role | null): string {
  if (role === 'SUPER_ADMIN') return '/admin/accounts'
  return role === 'LABOR' ? '/labor' : '/manager'
}

/** 移动端路由 → 项目配置里的功能模块标识（disabledModules 命中时隐藏入口并拦截直达） */
const MOBILE_ROUTE_MODULES: Record<string, string> = {
  'labor-home': 'home',
  'labor-new': 'home',
  'labor-edit': 'home',
  'labor-pick': 'home',
  'labor-detail': 'home',
  'manager-workbench': 'work',
  'manager-detail': 'work',
  'manager-edit': 'work',
  'manager-pick': 'work',
  'manager-conflict': 'work',
  overview: 'map',
  'labor-live': 'live',
  'manager-live': 'live',
}

/** 当前项目下移动端可用的首个落地页（优先角色首页，其次总图 / 我的） */
function firstMobilePath(approver: boolean, isDisabled: (module: string) => boolean): string {
  const candidates = approver
    ? [
        { path: '/manager', module: 'work' },
        { path: '/map', module: 'map' },
        { path: '/mine', module: '' },
      ]
    : [
        { path: '/labor', module: 'home' },
        { path: '/map', module: 'map' },
        { path: '/mine', module: '' },
      ]
  for (const item of candidates) {
    if (!item.module || !isDisabled(item.module)) return item.path
  }
  return '/mine'
}

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  // 管理台与移动端使用相互独立的会话（令牌与用户资料分开存储）：
  // 先按目标路由切换作用域，再校验对应作用域的登录态。
  auth.switchScope(to.meta.admin ? 'admin' : 'biz')
  // 项目配置决定请求头里的项目标识与页面展示名称：先取回配置再校验登录态，
  // 保证后续 /auth/me 等请求已经带上当前项目。
  const projects = useProjectStore()
  await waitAtMost(projects.ensure(), PREHEAT_TIMEOUT)
  projects.syncCodes()
  // 刷新页面时先校验令牌，避免用过期身份进入页面
  if (!auth.ready) await auth.restore()
  // 旧版本把超级管理员令牌共用存在业务键下：业务作用域不认超管身份，
  // 清掉避免访问移动端登录页时又被重定向回管理台。
  if (!to.meta.admin && auth.role === 'SUPER_ADMIN') auth.logoutLocal()
  const home = homeOf(auth.role)

  // 管理台独立登录页：超管已登录则直接进管理台；业务角色登录态允许打开以切换管理台账号
  if (to.name === 'admin-login') {
    return auth.authed && auth.role === 'SUPER_ADMIN' ? { path: '/admin/accounts', replace: true } : true
  }
  // 管理台只允许超级管理员：未登录或业务角色一律回管理台独立登录页，不走业务登录页
  if (to.meta.admin) {
    if (!auth.authed || auth.role !== 'SUPER_ADMIN') {
      const raw = to.fullPath
      const query = raw.startsWith('/admin/') && !raw.startsWith('/admin/login') ? { redirect: raw } : {}
      return { path: '/admin/login', replace: true, query }
    }
    // 当前项目禁用的管理模块不能通过直达链接进入
    const nav = to.meta.adminNav
    if (nav && projects.isModuleDisabled(nav, 'admin')) {
      const fallback = firstAdminNavPath((id) => projects.isModuleDisabled(id, 'admin'))
      if (fallback !== to.path) return { path: fallback, replace: true }
    }
    return true
  }

  if (to.meta.public) {
    return auth.authed && auth.role ? { path: home, replace: true } : true
  }
  if (!auth.authed || !auth.role) {
    // 记录原本要去的业务页（如 iOS 桌面图标交接 Safari 时的「导出后打印」深链），登录后跳回
    const redirect = to.fullPath && to.fullPath !== '/' ? { redirect: to.fullPath } : {}
    return { path: '/', replace: true, query: redirect }
  }
  const allowed = to.meta.role
    ? Array.isArray(to.meta.role)
      ? to.meta.role
      : [to.meta.role]
    : null
  if (allowed && !allowed.includes(auth.role)) {
    return { path: home, replace: true }
  }
  // 当前项目禁用的移动端模块不能通过直达链接进入
  const moduleId = typeof to.name === 'string' ? MOBILE_ROUTE_MODULES[to.name] : undefined
  if (moduleId && projects.isModuleDisabled(moduleId, 'biz')) {
    const fallback = firstMobilePath(auth.isApprover, (module) => projects.isModuleDisabled(module, 'biz'))
    if (fallback !== to.path) return { path: fallback, replace: true }
  }
  // 字典与地图是页面基础数据，预热失败也不拦路由，页面各自展示重试入口。
  // 占道总图首屏由 overview-bundle 一次带回 site + meta，不再在这里串行预热两次请求。
  // 管理台各页不依赖地图 / 字典，跳过预热避免进入管理台时多等两次请求。
  if (to.name !== 'overview' && !to.meta.admin) {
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
