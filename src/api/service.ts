import type { Role } from '@/types'
import { request } from './http'
import type {
  ApplicationDetailVO,
  ApplicationSummaryVO,
  ConflictGroupVO,
  ConflictHitVO,
  LoginVO,
  LiveMapVO,
  MeetingResultVO,
  MeetingVO,
  MetaVO,
  OverviewVO,
  PageResult,
  SiteMapVO,
  UserVO,
  WorkbenchSummaryVO,
} from './vo'

/** 逐条对应 docs/03-接口文档.md，页面与 store 只调用这里 */

// ---------------- 认证 ----------------
export function login(account: string, password: string, role: Role): Promise<LoginVO> {
  return request<LoginVO>('/auth/login', {
    method: 'POST',
    body: { account, password, role },
    auth: false,
  })
}

export function fetchMe(): Promise<UserVO> {
  return request<UserVO>('/auth/me')
}

export function logout(): Promise<null> {
  return request<null>('/auth/logout', { method: 'POST' })
}

export function updateProfile(input: { name: string; unit: string; phone: string }): Promise<UserVO> {
  return request<UserVO>('/profile', { method: 'PUT', body: input })
}

// ---------------- 字典 / 地图 ----------------
export function fetchMeta(): Promise<MetaVO> {
  return request<MetaVO>('/meta')
}

export function fetchSiteMap(): Promise<SiteMapVO> {
  return request<SiteMapVO>('/map/site')
}

export function fetchOverview(params: {
  date: string
  startTime: string
  endTime: string
  showConflict?: boolean
}): Promise<OverviewVO> {
  return request<OverviewVO>('/map/overview', {
    query: {
      date: params.date,
      startTime: params.startTime,
      endTime: params.endTime,
      showConflict: params.showConflict,
    },
  })
}

/**
 * 实时地图：服务器按「此刻」筛好的占道点位与路段着色。
 *
 * 时间判定放在后端：手机时间可能被改、时区也可能不对，实时高亮一旦跟着
 * 客户端时钟走，现场看到的会和后台记录对不上。
 */
export function fetchLiveMap(): Promise<LiveMapVO> {
  return request<LiveMapVO>('/map/live')
}

// ---------------- 占道申请 ----------------
/**
 * 列表归属范围：
 * - MINE：只查当前登录账号自己的单据（劳务端固定用它，管理员也不会越界）；
 * - ALL：查全部，仅管理员可用；
 * - 不传：兼容旧调用，由后端按角色给默认值。
 */
export type ListScope = 'MINE' | 'ALL'

export interface ListParams {
  scope?: ListScope
  status?: string[]
  keyword?: string
  occupyType?: string
  date?: string
  dateScope?: 'TODAY' | 'TOMORROW' | 'YESTERDAY' | 'ALL'
  page?: number
  size?: number
  sort?: 'UPDATED_DESC' | 'SUBMIT_ASC' | 'APPLY_DATE_ASC'
}

export function listApplications(params: ListParams = {}): Promise<PageResult<ApplicationSummaryVO>> {
  return request<PageResult<ApplicationSummaryVO>>('/applications', {
    query: {
      scope: params.scope,
      status: params.status,
      keyword: params.keyword,
      occupyType: params.occupyType,
      date: params.date,
      dateScope: params.dateScope,
      page: params.page ?? 0,
      size: params.size ?? 50,
      sort: params.sort,
    },
  })
}

/** scope=MINE：强制只允许打开自己的单据（劳务端页面用），管理员也不会例外 */
export function getApplication(id: string, scope?: ListScope): Promise<ApplicationDetailVO> {
  return request<ApplicationDetailVO>(`/applications/${encodeURIComponent(id)}`, {
    query: scope ? { scope } : undefined,
  })
}

export function createApplication(payload: Record<string, unknown>): Promise<ApplicationDetailVO> {
  return request<ApplicationDetailVO>('/applications', { method: 'POST', body: payload })
}

export function updateApplication(
  id: string,
  payload: Record<string, unknown>,
): Promise<ApplicationDetailVO> {
  return request<ApplicationDetailVO>(`/applications/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: payload,
  })
}

export function submitApplication(id: string): Promise<ApplicationDetailVO> {
  return request<ApplicationDetailVO>(`/applications/${encodeURIComponent(id)}/submit`, {
    method: 'POST',
  })
}

export function withdrawApplication(id: string): Promise<ApplicationDetailVO> {
  return request<ApplicationDetailVO>(`/applications/${encodeURIComponent(id)}/withdraw`, {
    method: 'POST',
  })
}

export function approveApplication(id: string, opinion: string): Promise<ApplicationDetailVO> {
  return request<ApplicationDetailVO>(`/applications/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    body: { opinion },
  })
}

export function rejectApplication(id: string, opinion: string): Promise<ApplicationDetailVO> {
  return request<ApplicationDetailVO>(`/applications/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    body: { opinion },
  })
}

export function approveWithEdit(id: string, payload: Record<string, unknown>): Promise<ApplicationDetailVO> {
  return request<ApplicationDetailVO>(`/applications/${encodeURIComponent(id)}/approve-with-edit`, {
    method: 'POST',
    body: payload,
  })
}

export function managerEdit(id: string, payload: Record<string, unknown>): Promise<ApplicationDetailVO> {
  return request<ApplicationDetailVO>(`/applications/${encodeURIComponent(id)}/manager-edit`, {
    method: 'PUT',
    body: payload,
  })
}

/**
 * 一键审批（占道总图，仅场保部）：按日期 + 时段把待审批单据一次批完。
 * 返回批成功的张数与逐张失败原因。
 */
export function approveBatch(payload: {
  date: string
  startTime: string
  endTime: string
  opinion?: string
}): Promise<{ approved: number; failed: { id: number; code: string; message: string }[] }> {
  return request('/applications/approve-batch', { method: 'POST', body: payload })
}

export function managerCreate(payload: Record<string, unknown>): Promise<ApplicationDetailVO> {
  return request<ApplicationDetailVO>('/applications/manager-create', { method: 'POST', body: payload })
}

export function cancelApplication(id: string): Promise<ApplicationDetailVO> {
  return request<ApplicationDetailVO>(`/applications/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
  })
}

export function applicationConflicts(id: string): Promise<ConflictHitVO[]> {
  return request<ConflictHitVO[]>(`/applications/${encodeURIComponent(id)}/conflicts`)
}

// ---------------- 工作台 / 冲突 / 协调会 ----------------
export function fetchWorkbench(): Promise<WorkbenchSummaryVO> {
  return request<WorkbenchSummaryVO>('/workbench/summary')
}

export function fetchConflicts(date?: string): Promise<ConflictGroupVO[]> {
  return request<ConflictGroupVO[]>('/conflicts', { query: { date } })
}

export function fetchConflictGroup(featureId: string, date?: string): Promise<ConflictGroupVO> {
  return request<ConflictGroupVO>(`/conflicts/${encodeURIComponent(featureId)}`, {
    query: { date },
  })
}

export function resolveConflicts(applicationIds: string[]): Promise<number> {
  return request<number>('/conflicts/resolve', {
    method: 'POST',
    body: { applicationIds: applicationIds.map((id) => Number(id)) },
  })
}

export function fetchMeeting(date: string): Promise<MeetingVO> {
  return request<MeetingVO>(`/meetings/${encodeURIComponent(date)}`)
}

export function confirmMeeting(date: string, force = false): Promise<MeetingResultVO> {
  return request<MeetingResultVO>(`/meetings/${encodeURIComponent(date)}/confirm`, {
    method: 'POST',
    body: { force },
  })
}
