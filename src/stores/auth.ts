import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { Role, UserProfile } from '@/types'
import { blankProfiles } from '@/api/profiles'
import {
  clearTokens,
  currentScope,
  hasToken,
  projectCodeOf,
  setSessionScope,
  setTokens,
  type SessionScope,
} from '@/api/http'
import { fetchMe, login as loginApi, logout as logoutApi, updateProfile as updateProfileApi } from '@/api/service'
import { mapUser } from '@/api/mappers'

const AUTH_KEY = 'hz-occupy-auth-v1'
const ADMIN_AUTH_KEY = 'hz-occupy-admin-auth-v1'

interface PersistedAuth {
  user: UserProfile | null
}

function authKey(scope: SessionScope): string {
  return scope === 'admin' ? ADMIN_AUTH_KEY : AUTH_KEY
}

function readAuth(scope: SessionScope): PersistedAuth {
  try {
    const raw = localStorage.getItem(authKey(scope))
    if (!raw) return { user: null }
    const parsed = JSON.parse(raw) as Partial<PersistedAuth>
    const user = parsed.user
    if (!user || typeof user !== 'object' || !user.role) return { user: null }
    return { user }
  } catch {
    return { user: null }
  }
}

function writeAuth(scope: SessionScope, value: UserProfile | null): void {
  try {
    if (value) localStorage.setItem(authKey(scope), JSON.stringify({ user: value }))
    else localStorage.removeItem(authKey(scope))
  } catch {
    /* 隐私模式忽略 */
  }
}

/**
 * 登录态
 *
 * 令牌由 api/http 统一保存与刷新；这里维护当前用户资料。
 * 刷新页面时先用本地缓存的用户信息渲染，再向 `/api/auth/me` 校验一次，
 * 令牌失效会被请求层自动刷新，刷新不了就退回登录页。
 */
export const useAuthStore = defineStore('auth', () => {
  const cached = readAuth(currentScope())
  const user = ref<UserProfile | null>(hasToken() ? cached.user : null)
  const ready = ref(false)
  const loading = ref(false)

  let restoring: Promise<void> | null = null

  const role = computed<Role | null>(() => user.value?.role ?? null)
  const authed = computed(() => Boolean(user.value && hasToken()))
  const isManager = computed(() => role.value === 'MANAGER')
  /** 片区经理：只负责第一级审批 */
  const isAreaManager = computed(() => role.value === 'AREA_MANAGER')
  /** 管理台专属超级管理员：仅可访问管理台（/admin/*），不能进入业务页面 */
  const isSuperAdmin = computed(() => role.value === 'SUPER_ADMIN')
  /**
   * 通用分包人员：劳务分包里单位为「通用分包」的账号。
   * 仅可查看，不可撤回申请（前端隐藏入口，后端接口同步拦截）；
   * 非审批角色，仍使用劳务端页面与占道总图只读视图。
   */
  const isGeneralSubcontractor = computed(() => {
    if (role.value !== 'LABOR') return false
    const u = user.value
    if (!u) return false
    return [u.unit, u.unitShort, u.name].some((value) => (value ?? '').includes('通用分包'))
  })
  /** 参与审批的角色（片区经理 / 场保部），数据可见范围按它放行 */
  const isApprover = computed(() => isManager.value || isAreaManager.value)
  const profile = computed<UserProfile>(() =>
    user.value ?? blankProfiles()[role.value ?? 'LABOR'],
  )
  /** 兼容旧页面写法：按角色取当前用户；未登录角色返回空白占位 */
  const profiles = computed<Record<Role, UserProfile>>(() => {
    const base = blankProfiles()
    if (!user.value) return base
    return { ...base, [user.value.role ?? 'LABOR']: user.value }
  })

  /**
   * 切换会话作用域：管理台（admin）与移动端业务（biz）各自独立保存令牌与用户资料，
   * 同一浏览器登录管理台不会挤掉移动端会话，反之亦然。
   * 由路由守卫在进入目标页面前调用；切换后需重新校验令牌（ready 置 false）。
   */
  function switchScope(next: SessionScope): void {
    if (currentScope() === next) return
    setSessionScope(next)
    restoring = null
    user.value = hasToken() ? readAuth(next).user : null
    ready.value = false
  }

  /** 校验本地令牌并拉取最新资料；只执行一次 */
  function restore(): Promise<void> {
    if (ready.value) return Promise.resolve()
    if (restoring) return restoring
    const scope = currentScope()
    restoring = (async () => {
      if (!hasToken()) {
        user.value = null
        writeAuth(scope, null)
        ready.value = true
        return
      }
      try {
        const me = mapUser(await fetchMe())
        user.value = me
        writeAuth(scope, me)
      } catch {
        // 令牌彻底失效：请求层已清理令牌，这里同步清用户
        if (!hasToken()) {
          user.value = null
          writeAuth(scope, null)
        }
      } finally {
        ready.value = true
        restoring = null
      }
    })()
    return restoring
  }

  async function login(account: string, password: string, next: Role): Promise<UserProfile> {
    loading.value = true
    try {
      const result = await loginApi(account.trim(), password, next, projectCodeOf(currentScope()))
      setTokens(result)
      const mapped = mapUser(result.user)
      user.value = mapped
      writeAuth(currentScope(), mapped)
      ready.value = true
      return mapped
    } finally {
      loading.value = false
    }
  }

  async function logout(): Promise<void> {
    try {
      if (hasToken()) await logoutApi()
    } catch {
      /* 令牌已过期也允许退出 */
    } finally {
      logoutLocal()
    }
  }

  function logoutLocal(): void {
    clearTokens()
    user.value = null
    writeAuth(currentScope(), null)
    ready.value = true
  }

  async function updateProfile(patch: { name: string; unit: string; phone: string }): Promise<boolean> {
    const name = patch.name.trim()
    const unit = patch.unit.trim()
    const phone = patch.phone.trim()
    if (!name || !unit || !phone) return false
    const saved = mapUser(await updateProfileApi({ name, unit, phone }))
    user.value = saved
    writeAuth(currentScope(), saved)
    return true
  }

  return {
    user,
    role,
    authed,
    ready,
    loading,
    isManager,
    isAreaManager,
    isSuperAdmin,
    isGeneralSubcontractor,
    isApprover,
    profile,
    profiles,
    switchScope,
    restore,
    login,
    logout,
    logoutLocal,
    updateProfile,
  }
})
