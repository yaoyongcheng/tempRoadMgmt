import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { Application, DraftState, FormValue } from '@/types'
import { mapDetail, mapSummary, toSaveRequest } from '@/api/mappers'
import {
  approveApplication,
  approveWithEdit,
  cancelApplication,
  confirmMeeting as confirmMeetingApi,
  createApplication,
  fetchWorkbench,
  getApplication,
  listApplications,
  managerCreate,
  managerEdit,
  rejectApplication,
  resolveConflicts,
  updateApplication,
  withdrawApplication,
  type ListParams,
  type ListScope,
} from '@/api/service'
import type { MeetingResultVO, WorkbenchSummaryVO } from '@/api/vo'
import { ApiError } from '@/api/http'
import { useAuthStore } from './auth'

const DRAFT_KEY = 'hz-occupy-draft-v1'

function readDraft(): DraftState | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY)
    return raw ? (JSON.parse(raw) as DraftState) : null
  } catch {
    return null
  }
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback
}

/**
 * 占道申请 store（接口驱动）
 *
 * - `summaries` 列表摘要，`details` 按 id 缓存的详情；`apps` 是两者合并后的视图数据。
 * - 列表接口不含 segments，摘要靠 occupyText / roadNamesText 展示；
 *   需要在页面里做冲突计算时，用 `ensureDayDetails(date)` 把当天开放单据的详情补齐。
 * - 写操作直接调后端，成功后刷新列表并回填详情，前端不再自己维护状态机。
 */
export const useOccupyStore = defineStore('occupy', () => {
  const auth = useAuthStore()

  const summaries = ref<Application[]>([])
  const details = ref<Record<string, Application>>({})
  const draft = ref<DraftState | null>(readDraft())
  const workbench = ref<WorkbenchSummaryVO | null>(null)

  const loading = ref(false)
  const saving = ref(false)
  const error = ref('')
  const loaded = ref(false)

  /** 列表分页状态：劳务列表按 10 条/页滚动加载，管理端等仍一次取 100 条 */
  const listPage = ref(0)
  const listSize = ref(100)
  const listTotal = ref(0)
  const hasNext = ref(false)
  const loadingMore = ref(false)
  const moreError = ref('')
  /** 首屏查询条件（如当前 tab 的 status），翻页时原样带上，保证页与页同源 */
  const listParams = ref<ListParams>({})

  const dayPromises = new Map<string, Promise<void>>()

  /**
   * 归属隔离：账号变化（登录、登出、换号）时清空所有与账号绑定的数据。
   *
   * 这些数据只存在于内存和 sessionStorage 里，登出时并不会自动消失。
   * 如果同一标签页换账号后不清，`loaded` 仍是 true，劳务列表会因为
   * 「已加载过」直接跳过重查，把上一个账号的单据原样显示出来。
   */
  function resetForAccount(): void {
    summaries.value = []
    details.value = {}
    workbench.value = null
    draft.value = null
    error.value = ''
    loading.value = false
    saving.value = false
    loaded.value = false
    listPage.value = 0
    listSize.value = 100
    listTotal.value = 0
    hasNext.value = false
    loadingMore.value = false
    moreError.value = ''
    listParams.value = {}
    try {
      sessionStorage.removeItem(DRAFT_KEY)
    } catch {
      /* 隐私模式禁用存储时忽略 */
    }
  }

  watch(
    () => auth.user?.id ?? '',
    () => resetForAccount(),
  )

  const apps = computed<Application[]>(() => {
    const listed = summaries.value.map((item) => details.value[item.id] ?? item)
    // ensureDayDetails 会把不在当前列表里的单据详情也缓存进来（冲突计算需要）
    const known = new Set(listed.map((item) => item.id))
    const extra = Object.values(details.value).filter((item) => !known.has(item.id))
    return [...listed, ...extra]
  })

  watch(
    draft,
    (value) => {
      try {
        if (value) sessionStorage.setItem(DRAFT_KEY, JSON.stringify(value))
        else sessionStorage.removeItem(DRAFT_KEY)
      } catch {
        /* 配额问题不影响提交 */
      }
    },
    { deep: true },
  )

  function setDraft(next: DraftState | null): void {
    draft.value = next
  }

  /**
   * 彻底清掉未提交的草稿（内存 + sessionStorage 各清一次）。
   *
   * 只把 ref 置 null 不够：ref 本来就是 null 时 watch 不会触发，存储里那份会留下来，
   * 下次刷新/新标签页又被读回来，「新建」就带出了上一次的占道位置与占道时段。
   */
  function clearDraft(): void {
    draft.value = null
    try {
      sessionStorage.removeItem(DRAFT_KEY)
    } catch {
      /* 隐私模式禁用存储时忽略 */
    }
  }

  function find(id: string): Application | undefined {
    return details.value[id] ?? summaries.value.find((app) => app.id === id)
  }

  async function loadList(params: ListParams = {}): Promise<void> {
    loading.value = true
    error.value = ''
    try {
      const page = await listApplications({ page: 0, size: 100, ...params })
      summaries.value = page.items.map(mapSummary)
      listParams.value = params
      listPage.value = page.page ?? 0
      listSize.value = page.size || 100
      listTotal.value = page.total
      hasNext.value = page.hasNext
      loaded.value = true
    } catch (err) {
      error.value = errorText(err, '申请列表加载失败')
    } finally {
      loading.value = false
    }
  }

  /**
   * 列表首屏（劳务端）：每页 size 条，替换当前列表并重置分页游标。
   *
   * `params` 会记下来供 `loadMore` 续页使用（例如当前 tab 的 status）；
   * 与 `loadList` 的区别只在条数：管理端工作台、占道总图需要一次拿到较多单据
   * 做本地匹配，仍走 100 条的 `loadList`，互不影响。
   */
  async function loadListPaged(size = 10, params: ListParams = {}): Promise<void> {
    loading.value = true
    error.value = ''
    moreError.value = ''
    try {
      const page = await listApplications({ page: 0, size, ...params })
      summaries.value = page.items.map(mapSummary)
      listParams.value = params
      listPage.value = page.page ?? 0
      listSize.value = page.size || size
      listTotal.value = page.total
      hasNext.value = page.hasNext
      loaded.value = true
    } catch (err) {
      error.value = errorText(err, '申请列表加载失败')
    } finally {
      loading.value = false
    }
  }

  /** 滚动到底追加下一页；按 id 去重，避免翻页期间新增单据造成重复 */
  async function loadMore(): Promise<void> {
    if (loadingMore.value || !hasNext.value) return
    loadingMore.value = true
    moreError.value = ''
    try {
      const next = listPage.value + 1
      const page = await listApplications({ page: next, size: listSize.value, ...listParams.value })
      const seen = new Set(summaries.value.map((item) => item.id))
      const appended = page.items
        .map(mapSummary)
        .filter((item) => !seen.has(item.id))
      summaries.value = [...summaries.value, ...appended]
      listPage.value = page.page ?? next
      listTotal.value = page.total
      hasNext.value = page.hasNext
    } catch (err) {
      // 追加失败只影响底部提示，不清空已加载的列表
      moreError.value = errorText(err, '加载更多失败')
    } finally {
      loadingMore.value = false
    }
  }

  async function loadDetail(id: string, scope?: ListScope): Promise<Application | undefined> {
    try {
      const vo = await getApplication(id, scope)
      const mapped = mapDetail(vo)
      details.value = { ...details.value, [id]: mapped }
      return mapped
    } catch (err) {
      error.value = errorText(err, '单据加载失败')
      return undefined
    }
  }

  /** 把某天所有待审批 / 已审批单据的详情补齐，供页面做冲突计算 */
  async function ensureDayDetails(date: string): Promise<void> {
    if (!date) return
    const existing = dayPromises.get(date)
    if (existing) return existing
    const task = (async () => {
      try {
        const page = await listApplications({
          status: ['PENDING', 'SITE_PENDING', 'APPROVED'],
          date,
          page: 0,
          size: 50,
        })
        await Promise.all(
          page.items.map(async (item) => {
            const id = String(item.id)
            if (details.value[id]) return
            try {
              details.value = { ...details.value, [id]: mapDetail(await getApplication(id)) }
            } catch {
              /* 单张失败不影响其它冲突判断 */
            }
          }),
        )
      } catch {
        /* 冲突提示属于增强信息，静默失败 */
      }
    })()
    dayPromises.set(date, task)
    return task
  }

  function invalidateDays(): void {
    dayPromises.clear()
  }

  async function refreshAfterWrite(app?: Application): Promise<void> {
    if (app) details.value = { ...details.value, [app.id]: app }
    // 劳务端刷新也只取自己的单据，避免写完后短暂把他人数据载进内存
    await loadList(auth.isApprover ? {} : { scope: 'MINE' })
    if (auth.isApprover) await loadWorkbench()
  }

  /** 保存草稿：新建或覆盖编辑中的单据 */
  async function saveLaborDraft(form: FormValue, editingId?: string): Promise<Application> {
    saving.value = true
    try {
      const payload = toSaveRequest(form, false)
      const vo = editingId
        ? await updateApplication(editingId, payload)
        : await createApplication(payload)
      draft.value = null
      const mapped = mapDetail(vo)
      await refreshAfterWrite(mapped)
      return mapped
    } finally {
      saving.value = false
    }
  }

  /** 提交（新建或修改后重提） */
  async function submitLabor(form: FormValue, editingId?: string): Promise<Application> {
    saving.value = true
    try {
      const payload = toSaveRequest(form, true)
      const vo = editingId
        ? await updateApplication(editingId, payload)
        : await createApplication(payload)
      draft.value = null
      const mapped = mapDetail(vo)
      await refreshAfterWrite(mapped)
      return mapped
    } finally {
      saving.value = false
    }
  }

  async function withdraw(id: string): Promise<void> {
    const app = mapDetail(await withdrawApplication(id))
    await refreshAfterWrite(app)
  }

  async function approve(id: string, opinion: string): Promise<void> {
    const app = mapDetail(await approveApplication(id, opinion.trim() || '同意'))
    await refreshAfterWrite(app)
  }

  async function reject(id: string, opinion: string): Promise<void> {
    const app = mapDetail(await rejectApplication(id, opinion))
    await refreshAfterWrite(app)
  }

  /** 管理员修改单据；pass=true 时「修改后通过」并留下调整说明 */
  async function saveManagerEdit(
    id: string,
    form: FormValue,
    opts: { pass: boolean; adjustNote?: string },
  ): Promise<Application> {
    const payload = toSaveRequest(form, opts.pass)
    const vo = opts.pass
      ? await approveWithEdit(id, { ...payload, adjustNote: opts.adjustNote?.trim() || '' })
      : await managerEdit(id, payload)
    const app = mapDetail(vo)
    await refreshAfterWrite(app)
    return app
  }

  /** 总图上现场补录，后端直接置为已审批 */
  async function createManager(form: FormValue): Promise<Application> {
    const app = mapDetail(await managerCreate(toSaveRequest(form, true)))
    await refreshAfterWrite(app)
    return app
  }

  async function cancelOccupy(id: string): Promise<void> {
    const app = mapDetail(await cancelApplication(id))
    await refreshAfterWrite(app)
  }

  /** 协调会：保留最早提交的原单，驳回其余冲突单 */
  async function resolveKeepFirst(ids: string[]): Promise<number> {
    const count = await resolveConflicts(ids)
    details.value = {}
    invalidateDays()
    await refreshAfterWrite()
    return count
  }

  /** 协调会收口；仍有冲突时后端返回 409，页面据此二次确认 */
  async function confirmMeeting(date: string, force = false): Promise<MeetingResultVO> {
    const result = await confirmMeetingApi(date, force)
    details.value = {}
    invalidateDays()
    await refreshAfterWrite()
    return result
  }

  async function loadWorkbench(): Promise<void> {
    try {
      workbench.value = await fetchWorkbench()
    } catch {
      workbench.value = null
    }
  }

  return {
    apps,
    summaries,
    details,
    draft,
    workbench,
    loading,
    saving,
    error,
    loaded,
    listPage,
    listSize,
    listTotal,
    hasNext,
    loadingMore,
    moreError,
    listParams,
    setDraft,
    clearDraft,
    find,
    loadList,
    loadListPaged,
    loadMore,
    loadDetail,
    ensureDayDetails,
    invalidateDays,
    saveLaborDraft,
    submitLabor,
    withdraw,
    approve,
    reject,
    saveManagerEdit,
    createManager,
    cancelOccupy,
    resolveKeepFirst,
    confirmMeeting,
    loadWorkbench,
  }
})
