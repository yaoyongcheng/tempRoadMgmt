import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { Role, UserProfile } from '@/types'
import { blankProfiles } from '@/api/profiles'
import { clearTokens, hasToken, setTokens } from '@/api/http'
import { fetchMe, login as loginApi, logout as logoutApi, updateProfile as updateProfileApi } from '@/api/service'
import { mapUser } from '@/api/mappers'

const AUTH_KEY = 'hz-occupy-auth-v1'

interface PersistedAuth {
  user: UserProfile | null
}

function readAuth(): PersistedAuth {
  try {
    const raw = localStorage.getItem(AUTH_KEY)
    if (!raw) return { user: null }
    const parsed = JSON.parse(raw) as Partial<PersistedAuth>
    const user = parsed.user
    if (!user || typeof user !== 'object' || !user.role) return { user: null }
    return { user }
  } catch {
    return { user: null }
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
  const cached = readAuth()
  const user = ref<UserProfile | null>(hasToken() ? cached.user : null)
  const ready = ref(false)
  const loading = ref(false)

  let restoring: Promise<void> | null = null

  const role = computed<Role | null>(() => user.value?.role ?? null)
  const authed = computed(() => Boolean(user.value && hasToken()))
  const isManager = computed(() => role.value === 'MANAGER')
  /** 片区经理：只负责第一级审批 */
  const isAreaManager = computed(() => role.value === 'AREA_MANAGER')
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

  watch(user, (value) => {
    try {
      if (value) localStorage.setItem(AUTH_KEY, JSON.stringify({ user: value }))
      else localStorage.removeItem(AUTH_KEY)
    } catch {
      /* 隐私模式忽略 */
    }
  })

  /** 校验本地令牌并拉取最新资料；只执行一次 */
  function restore(): Promise<void> {
    if (ready.value) return Promise.resolve()
    if (restoring) return restoring
    restoring = (async () => {
      if (!hasToken()) {
        user.value = null
        ready.value = true
        return
      }
      try {
        user.value = mapUser(await fetchMe())
      } catch {
        // 令牌彻底失效：请求层已清理令牌，这里同步清用户
        if (!hasToken()) user.value = null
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
      const result = await loginApi(account.trim(), password, next)
      setTokens(result)
      const mapped = mapUser(result.user)
      user.value = mapped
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
    ready.value = true
  }

  async function updateProfile(patch: { name: string; unit: string; phone: string }): Promise<boolean> {
    const name = patch.name.trim()
    const unit = patch.unit.trim()
    const phone = patch.phone.trim()
    if (!name || !unit || !phone) return false
    const saved = mapUser(await updateProfileApi({ name, unit, phone }))
    user.value = saved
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
    isApprover,
    profile,
    profiles,
    restore,
    login,
    logout,
    logoutLocal,
    updateProfile,
  }
})
