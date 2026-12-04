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

  const dayPromises = new Map<string, Promise<void>>()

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

  function find(id: string): Application | undefined {
    return details.value[id] ?? summaries.value.find((app) => app.id === id)
  }

  async function loadList(params: ListParams = {}): Promise<void> {
    loading.value = true
    error.value = ''
    try {
      const page = await listApplications({ page: 0, size: 100, ...params })
      summaries.value = page.items.map(mapSummary)
      loaded.value = true
    } catch (err) {
      error.value = errorText(err, '申请列表加载失败')
    } finally {
      loading.value = false
    }
  }

  async function loadDetail(id: string): Promise<Application | undefined> {
    try {
      const vo = await getApplication(id)
      const mapped = mapDetail(vo)
      details.value = { ...details.value, [id]: mapped }
      return mapped
    } catch (err) {
      error.value = errorText(err, '单据加载失败')
      return undefined
    }
  }

  /** 把某天所有待审批 / 已通过单据的详情补齐，供页面做冲突计算 */
  async function ensureDayDetails(date: string): Promise<void> {
    if (!date) return
    const existing = dayPromises.get(date)
    if (existing) return existing
    const task = (async () => {
      try {
        const page = await listApplications({
          status: ['PENDING', 'APPROVED'],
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
    await loadList()
    if (auth.isManager) await loadWorkbench()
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

  /** 总图上现场补录，后端直接置为已通过 */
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
    setDraft,
    find,
    loadList,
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
