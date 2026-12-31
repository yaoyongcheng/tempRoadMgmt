import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { ApiError, projectCodeOf, setProjectCode, type SessionScope } from '@/api/http'
import { fetchProjects } from '@/api/service'
import type { ProjectVO } from '@/api/vo'
import { useMapStore } from './map'
import { useMetaStore } from './meta'

/** 配置未加载或接口不可用时的默认项目名称（与管理台 / 移动端当前归属保持一致） */
export const FALLBACK_ADMIN_PROJECT_NAME = '武汉楚能二期'
export const FALLBACK_MOBILE_PROJECT_NAME = '武汉储能二期'

const LIST_VIEW_KEY = 'hz-occupy-list-view-v1'
const OVERVIEW_VIEW_KEY = 'hz-occupy-overview-view-v1'

function fallbackProject(code = 'chuneng2'): ProjectVO {
  return {
    code,
    name: FALLBACK_ADMIN_PROJECT_NAME,
    adminName: FALLBACK_ADMIN_PROJECT_NAME,
    mobileName: FALLBACK_MOBILE_PROJECT_NAME,
    default: true,
    mobileKey: 'chuneng2-mobile',
    mobileEnabled: true,
    disabledModules: [],
  }
}

/**
 * 多项目配置状态（GET /api/projects）
 *
 * - 项目标识、管理台名称、移动端名称、默认归属、移动端可用性与功能入口全部由后端配置下发；
 * - 管理台与移动端各自保存当前项目，默认都落在配置的默认项目上（未切换时为武汉楚能二期 / 移动端展示武汉储能二期）；
 * - 切换项目后清空地图、字典与列表现场等跨项目缓存，并让当前页面按项目重新挂载拉取数据；
 * - 后续新增项目只需补充后端 config/projects.json，前端无需改代码即可选择、展示并隔离数据。
 */
export const useProjectStore = defineStore('project', () => {
  const projects = ref<ProjectVO[]>([])
  const defaultProject = ref('chuneng2')
  const loaded = ref(false)
  const loading = ref(false)
  const error = ref('')

  const adminCode = ref(projectCodeOf('admin'))
  const bizCode = ref(projectCodeOf('biz'))
  const adminRevision = ref(0)
  const bizRevision = ref(0)

  let pending: Promise<void> | null = null

  const adminProjects = computed<ProjectVO[]>(() => projects.value)
  /** 移动端只展示配置为开放移动端接入的项目 */
  const mobileProjects = computed<ProjectVO[]>(() => projects.value.filter((item) => item.mobileEnabled !== false))
  const availableMobileProjects = computed<ProjectVO[]>(() =>
    mobileProjects.value.length ? mobileProjects.value : projects.value,
  )

  function findProject(code: string): ProjectVO | undefined {
    return projects.value.find((item) => item.code === code)
  }

  function pickCode(raw: string, list: ProjectVO[], preferredDefault: string): string {
    if (raw && list.some((item) => item.code === raw)) return raw
    if (preferredDefault && list.some((item) => item.code === preferredDefault)) return preferredDefault
    return list[0]?.code || ''
  }

  const adminActiveCode = computed(() => pickCode(adminCode.value, adminProjects.value, defaultProject.value))
  const mobileActiveCode = computed(() => {
    const list = availableMobileProjects.value
    const preferred = mobileProjects.value.some((item) => item.code === defaultProject.value)
      ? defaultProject.value
      : list[0]?.code || ''
    return pickCode(bizCode.value, list, preferred)
  })
  const adminProject = computed<ProjectVO | null>(() => findProject(adminActiveCode.value) || null)
  const mobileProject = computed<ProjectVO | null>(() => findProject(mobileActiveCode.value) || null)

  /** 管理台展示名（当前项目） */
  const adminName = computed(
    () => adminProject.value?.adminName || adminProject.value?.name || FALLBACK_ADMIN_PROJECT_NAME,
  )
  /** 移动端展示名（当前项目，与管理台名称可以不同） */
  const mobileName = computed(
    () => mobileProject.value?.mobileName || mobileProject.value?.name || FALLBACK_MOBILE_PROJECT_NAME,
  )

  function syncCodes(): void {
    if (!projects.value.length) return
    adminCode.value = adminActiveCode.value
    if (adminCode.value) setProjectCode(adminCode.value, 'admin')
    bizCode.value = mobileActiveCode.value
    if (bizCode.value) setProjectCode(bizCode.value, 'biz')
  }

  function ensure(force = false): Promise<void> {
    if (pending) return pending
    if (loaded.value && !force) return Promise.resolve()
    loading.value = true
    error.value = ''
    pending = (async () => {
      try {
        const result = await fetchProjects()
        const list = Array.isArray(result?.projects) ? result.projects : []
        if (list.length) {
          projects.value = list
          defaultProject.value = result.defaultProject || list.find((item) => item.default)?.code || list[0].code
          loaded.value = true
          syncCodes()
          return
        }
        throw new Error('empty')
      } catch (err) {
        error.value = err instanceof ApiError ? err.message : '项目配置加载失败'
        if (!projects.value.length) {
          const fallback = fallbackProject('chuneng2')
          projects.value = [fallback]
          defaultProject.value = fallback.code
          loaded.value = true
          syncCodes()
        }
      } finally {
        loading.value = false
        pending = null
      }
    })()
    return pending
  }

  /** 当前项目是否禁用了某功能模块（管理台菜单项 / 移动端入口按它过滤） */
  function isModuleDisabled(module: string, scope: SessionScope): boolean {
    const item = scope === 'admin' ? adminProject.value : mobileProject.value
    const list = item?.disabledModules
    if (!Array.isArray(list)) return false
    const needle = module.trim().toLowerCase()
    return list.some((value) => String(value).trim().toLowerCase() === needle)
  }

  /** 清空随项目变化的数据缓存，避免切换后残留上一个项目的地图 / 字典 / 列表现场 */
  function resetProjectScopedState(): void {
    useMapStore().reset()
    useMetaStore().reset()
    try {
      sessionStorage.removeItem(LIST_VIEW_KEY)
      sessionStorage.removeItem(OVERVIEW_VIEW_KEY)
    } catch {
      /* 隐私模式忽略 */
    }
  }

  /** 管理台切换项目（超级管理员可在任意启用项目间切换，无需重新登录） */
  function switchAdmin(code: string): boolean {
    if (!projects.value.some((item) => item.code === code)) return false
    adminCode.value = code
    setProjectCode(code, 'admin')
    adminRevision.value += 1
    resetProjectScopedState()
    return true
  }

  /** 移动端切换项目（登录页选择或退出登录后切换） */
  function switchMobile(code: string): boolean {
    if (!availableMobileProjects.value.some((item) => item.code === code)) return false
    bizCode.value = code
    setProjectCode(code, 'biz')
    bizRevision.value += 1
    resetProjectScopedState()
    return true
  }

  return {
    projects,
    adminProjects,
    mobileProjects,
    availableMobileProjects,
    defaultProject,
    loaded,
    loading,
    error,
    adminCode,
    bizCode,
    adminRevision,
    bizRevision,
    adminActiveCode,
    mobileActiveCode,
    adminProject,
    mobileProject,
    adminName,
    mobileName,
    ensure,
    syncCodes,
    isModuleDisabled,
    switchAdmin,
    switchMobile,
  }
})
