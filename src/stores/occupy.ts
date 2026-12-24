import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { Application, DraftState, FormValue, PickDraft } from '@/types'
import { mapDetail, mapSummary, toSaveRequest } from '@/api/mappers'
import {
  approveApplication,
  approveBatch as approveBatchApi,
  cancelApplication,
  createApplication,
  fetchApplicationDayDetails,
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
import type { ApplicationDetailVO, WorkbenchSummaryVO } from '@/api/vo'
import { ApiError } from '@/api/http'
import { queryKey } from '@/utils/listQuery'
import { useAuthStore } from './auth'
import { useFieldHistoryStore } from './fieldHistory'
import { useReasonHistoryStore } from './reasonHistory'

const DRAFT_KEY = 'hz-occupy-draft-v1'
const PICK_KEY = 'hz-occupy-pick-v1'

function readDraft(): DraftState | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY)
    return raw ? (JSON.parse(raw) as DraftState) : null
  } catch {
    return null
  }
}

function readPick(): PickDraft | null {
  try {
    const raw = sessionStorage.getItem(PICK_KEY)
    return raw ? (JSON.parse(raw) as PickDraft) : null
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
  const reasonHistory = useReasonHistoryStore()
  const fieldHistory = useFieldHistoryStore()

  /** 保存 / 提交成功后记录申请单位、联系人、联系电话，作为后续输入的历史候选项 */
  function rememberFormFields(form: FormValue): void {
    fieldHistory.remember({
      unitShort: form.unitShort,
      applicantUnit: form.applicantUnit,
      contact: form.contact,
      phone: form.phone,
    })
  }

  const summaries = ref<Application[]>([])
  const details = ref<Record<string, Application>>({})
  const draft = ref<DraftState | null>(readDraft())
  /** 编辑本单 ↔ 选择占道位置（管理端）的临时草稿，见 PickDraft */
  const pickDraft = ref<PickDraft | null>(readPick())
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
  /**
   * 列表「真正生效」的查询口径指纹（见 utils/listQuery）。
   *
   * 页面拿当前搜索框 / 档位的条件现算一个指纹来比对：不一致说明列表还是旧条件的
   * 数据（防抖窗口内、重查在途），此时禁止续页，避免旧条件那一页混进新结果。
   */
  const listKey = ref('')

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
    pickDraft.value = null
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
    listKey.value = ''
    try {
      sessionStorage.removeItem(DRAFT_KEY)
      sessionStorage.removeItem(PICK_KEY)
    } catch {
      /* 隐私模式禁用存储时忽略 */
    }
  }

  watch(
    () => auth.user?.id ?? '',
    () => resetForAccount(),
  )

  /**
   * 列表视图数据：**只**来自当前这一轮列表查询结果。
   *
   * 这里刻意不再把 `details` 里多出来的单据并进来。`details` 是全局详情缓存，
   * `ensureDayDetails`（总图冲突计算）、详情页、写操作都会往里塞并不在当前列表里的单据；
   * 一旦并进 `apps`，列表就变成「后端返回的结果 ∪ 历史看过的单据」：
   *   - 搜索无匹配时后端返回空集，缓存里的单据仍会把列表撑满（看起来像没搜索）；
   *   - 续页时这些缓存单据夹在中间，出现搜索词之外的单据。
   * 需要「列表 + 缓存」全集的只有冲突计算，用下面的 `cachedApps`。
   */
  const apps = computed<Application[]>(() =>
    summaries.value.map((item) => details.value[item.id] ?? item),
  )

  /**
   * 列表 + 详情缓存的全集，仅供冲突判定使用。
   *
   * 冲突要跟「当天所有开放单据」比对，而被比对的单据未必在当前这一页 / 这一档里
   * （`ensureDayDetails` 会单独把它们拉进来），所以这里必须带上缓存。
   * 列表渲染绝不能用它——它不受搜索条件约束。
   */
  const cachedApps = computed<Application[]>(() => {
    const known = new Set(apps.value.map((item) => item.id))
    const extra = Object.values(details.value).filter((item) => !known.has(item.id))
    return extra.length ? [...apps.value, ...extra] : apps.value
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

  watch(
    pickDraft,
    (value) => {
      try {
        if (value) sessionStorage.setItem(PICK_KEY, JSON.stringify(value))
        else sessionStorage.removeItem(PICK_KEY)
      } catch {
        /* 配额问题不影响提交 */
      }
    },
    { deep: true },
  )

  /** 写选段页的临时草稿：进入时放当前表单，返回编辑页后由编辑页取走并清空 */
  function setPickDraft(next: PickDraft | null): void {
    pickDraft.value = next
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
      listKey.value = queryKey(params)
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
  /**
   * 列表请求序号：每次重查（切 tab / 改关键字）都 +1。
   *
   * 没有它会出现「已审批档里混进待审批单据」：用户滑到底触发续页的同时切了 tab，
   * 旧档的第 N 页晚到，`loadMore` 把那一页并进了新档的列表。序号一变，
   * 旧请求的结果直接丢弃，列表只认最后一次重查的口径。
   */
  let listSeq = 0

  async function loadListPaged(size = 10, params: ListParams = {}): Promise<void> {
    const seq = ++listSeq
    loading.value = true
    error.value = ''
    moreError.value = ''
    try {
      const page = await listApplications({ page: 0, size, ...params })
      if (seq !== listSeq) return
      summaries.value = page.items.map(mapSummary)
      listParams.value = params
      listKey.value = queryKey(params)
      listPage.value = page.page ?? 0
      listSize.value = page.size || size
      listTotal.value = page.total
      hasNext.value = page.hasNext
      loaded.value = true
    } catch (err) {
      if (seq !== listSeq) return
      error.value = errorText(err, '申请列表加载失败')
    } finally {
      if (seq === listSeq) loading.value = false
    }
  }

  /**
   * 滚动到底追加下一页；按 id 去重，避免翻页期间新增单据造成重复。
   *
   * `activeKey` 是调用方按「当前搜索框 / 当前档位」现算的查询口径：
   * 与列表实际生效的口径不一致，说明列表还是旧条件的数据（改了关键字但重查还没回来），
   * 这时续页会把旧关键字的下一页并进来 —— 直接不续，等重查落地。
   * 不传则只按 store 自己记录的口径续页（劳务端客户端过滤，天然不需要）。
   */
  async function loadMore(activeKey?: string): Promise<void> {
    // loading 期间不可续页：此时 listParams / listPage 可能还是上一个 tab 的
    if (loadingMore.value || loading.value || !hasNext.value) return
    if (activeKey !== undefined && activeKey !== listKey.value) return
    const seq = listSeq
    loadingMore.value = true
    moreError.value = ''
    try {
      const next = listPage.value + 1
      const page = await listApplications({ page: next, size: listSize.value, ...listParams.value })
      // 期间切过 tab / 改过关键字：这批属于旧口径，直接丢弃
      if (seq !== listSeq) return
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
      if (seq !== listSeq) return
      moreError.value = errorText(err, '加载更多失败')
    } finally {
      // 在途标志必须无条件复位：被序号守卫丢弃的那一批也要解开，
      // 否则 loadingMore 卡住 true，之后所有续页都会被第一行拦掉（列表停在 10 条）。
      loadingMore.value = false
    }
  }

  /**
   * 加载单张详情。fromMap=true 表示从占道总图气泡进入：
   * 不按片区拦截，任何片区经理都能查看单据详情。
   */
  async function loadDetail(id: string, scope?: ListScope, fromMap = false): Promise<Application | undefined> {
    try {
      const vo = await getApplication(id, scope, fromMap)
      const mapped = mapDetail(vo)
      details.value = { ...details.value, [id]: mapped }
      return mapped
    } catch (err) {
      error.value = errorText(err, '单据加载失败')
      return undefined
    }
  }

  /** 把批量接口返回的详情写入缓存；已有详情的单据不覆盖（与旧逐单补齐口径一致） */
  function mergeDetails(items: ApplicationDetailVO[]): void {
    if (!items.length) return
    const next = { ...details.value }
    let changed = false
    for (const vo of items) {
      const id = String(vo.id)
      if (next[id]) continue
      next[id] = mapDetail(vo)
      changed = true
    }
    if (changed) details.value = next
  }

  /** 把某天所有待审批 / 已审批单据的详情补齐，供页面做冲突计算 */
  function ensureDayDetails(date: string): Promise<void> {
    return ensureDayDetailsMany([date])
  }

  /**
   * 一次请求补齐多天的开放单据详情（总图首屏把当前周期与次日合并成一次批量查询）。
   * 已存在未过期缓存的日期不重复请求；失败静默（冲突提示属于增强信息）。
   */
  async function ensureDayDetailsMany(dates: string[]): Promise<void> {
    const targets: string[] = []
    for (const date of dates) {
      if (date && !dayPromises.has(date) && !targets.includes(date)) targets.push(date)
    }
    if (!targets.length) {
      const pending = dates
        .map((date) => dayPromises.get(date))
        .filter((task): task is Promise<void> => Boolean(task))
      await Promise.all(pending)
      return
    }
    const task = (async () => {
      try {
        const result = await fetchApplicationDayDetails(targets)
        mergeDetails(result.items)
      } catch {
        /* 冲突提示属于增强信息，静默失败 */
      }
    })()
    for (const date of targets) dayPromises.set(date, task)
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
      const payload = toSaveRequest(form, false, true)
      const vo = editingId
        ? await updateApplication(editingId, payload)
        : await createApplication(payload)
      draft.value = null
      // 后端已落库，前端同步刷新内存与本地缓存（按当前用户，最多保留最近 5 条）
      reasonHistory.remember(form.reason)
      rememberFormFields(form)
      const mapped = mapDetail(vo)
      await refreshAfterWrite(mapped)
      return mapped
    } finally {
      saving.value = false
    }
  }

  /** 提交（新建 / 一键新建 / 继续填写） */
  async function submitLabor(form: FormValue, editingId?: string): Promise<Application> {
    saving.value = true
    try {
      const payload = toSaveRequest(form, true, true)
      const vo = editingId
        ? await updateApplication(editingId, payload)
        : await createApplication(payload)
      draft.value = null
      // 后端已落库，前端同步刷新内存与本地缓存（按当前用户，最多保留最近 5 条）
      reasonHistory.remember(form.reason)
      rememberFormFields(form)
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

  /**
   * 管理员修改单据（详情页「编辑本单」与总图改单共用）。
   * 只保存，不改审批状态：通过/驳回走各自的动作。
   */
  async function saveManagerEdit(id: string, form: FormValue): Promise<Application> {
    const vo = await managerEdit(id, toSaveRequest(form, false))
    rememberFormFields(form)
    const app = mapDetail(vo)
    await refreshAfterWrite(app)
    return app
  }

  /** 总图一键审批：只终审本时段预审批（片区经理环节不参与），返回成功张数 */
  async function approveBatch(date: string, startTime: string, endTime: string): Promise<number> {
    const result = await approveBatchApi({ date, startTime, endTime, opinion: '同意' })
    // 审批改了状态：列表与按日缓存都失效，交给页面重新拉
    invalidateDays()
    return result.approved
  }

  /** 总图上现场补录，后端直接置为已审批 */
  async function createManager(form: FormValue): Promise<Application> {
    const app = mapDetail(await managerCreate(toSaveRequest(form, true)))
    rememberFormFields(form)
    await refreshAfterWrite(app)
    return app
  }

  async function cancelOccupy(id: string): Promise<void> {
    const app = mapDetail(await cancelApplication(id))
    await refreshAfterWrite(app)
  }

  /** 冲突收口：保留最早提交的原单，驳回其余冲突单 */
  async function resolveKeepFirst(ids: string[]): Promise<number> {
    const count = await resolveConflicts(ids)
    details.value = {}
    invalidateDays()
    await refreshAfterWrite()
    return count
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
    cachedApps,
    summaries,
    details,
    draft,
    pickDraft,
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
    listKey,
    setDraft,
    setPickDraft,
    clearDraft,
    find,
    loadList,
    loadListPaged,
    loadMore,
    loadDetail,
    ensureDayDetails,
    ensureDayDetailsMany,
    invalidateDays,
    saveLaborDraft,
    submitLabor,
    withdraw,
    approve,
    reject,
    saveManagerEdit,
    approveBatch,
    createManager,
    cancelOccupy,
    resolveKeepFirst,
    loadWorkbench,
  }
})
