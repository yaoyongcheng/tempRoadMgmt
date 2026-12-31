import type { Role } from '@/types'
import { request } from './http'
import type {
  ApplicationBatchVO,
  MapDistrictVO,
  ApplicationDetailVO,
  ApplicationSummaryVO,
  ConflictGroupVO,
  ConflictHitVO,
  LoginVO,
  LiveMapVO,
  MapVersionVO,
  MetaVO,
  OverviewBundleVO,
  OverviewVO,
  PageResult,
  ProjectListVO,
  ApplicationFieldHistoryVO,
  ReasonHistoryVO,
  SiteMapVO,
  UserVO,
  WorkbenchSummaryVO,
} from './vo'

/** 逐条对应 docs/03-接口文档.md，页面与 store 只调用这里 */

// ---------------- 项目配置 ----------------
/** 启用中的项目清单（公开接口，登录页也用于展示当前项目名称与可切换项目） */
export function fetchProjects(): Promise<ProjectListVO> {
  return request<ProjectListVO>('/projects', { auth: false })
}

// ---------------- 认证 ----------------
export function login(account: string, password: string, role: Role, projectCode = ''): Promise<LoginVO> {
  return request<LoginVO>('/auth/login', {
    method: 'POST',
    body: { account, password, role, projectCode },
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

// ---------------- 申请原因历史（按用户） ----------------
/** 服务端保存的当前用户最近使用原因（最新在前，最多 5 条） */
export function fetchReasonHistory(): Promise<ReasonHistoryVO> {
  return request<ReasonHistoryVO>('/reason-history')
}

/** 把浏览器本地旧历史合并到服务端（仅首次升级迁移时调用） */
export function syncReasonHistory(items: string[]): Promise<ReasonHistoryVO> {
  return request<ReasonHistoryVO>('/reason-history/sync', { method: 'POST', body: { items } })
}

// ---------------- 申请表单历史填写记录（按用户） ----------------
/** 当前用户历史填写的申请单位 / 联系人 / 联系电话（仅作输入候选项提示） */
export function fetchApplicationFieldHistory(): Promise<ApplicationFieldHistoryVO> {
  return request<ApplicationFieldHistoryVO>('/applications/field-history')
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
 * 占道总图首屏批量接口：一次返回 { overview, site, meta }，
 * 三个字段分别与 `/map/overview`、`/map/site`、`/meta` 的 data 同构。
 * 旧接口保持不变，其他页面仍可各自调用。
 */
export function fetchOverviewBundle(params: {
  date: string
  startTime: string
  endTime: string
  showConflict?: boolean
}): Promise<OverviewBundleVO> {
  return request<OverviewBundleVO>('/map/overview-bundle', {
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

/** 当前地图快照版本：轻量轮询用，管理台同步地图后移动端据此自动重拉底图与道路要素。 */
export function fetchMapVersion(): Promise<MapVersionVO> {
  return request<MapVersionVO>('/map/version')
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
  /**
   * 排序口径：
   * - `OCCUPY_START_DESC` 占道时段开始时刻倒序（越晚开始越靠前，审批/申请列表用）
   * - `OCCUPY_START_ASC`  占道时段开始时刻正序（待审批列表用）
   * - `UPDATED_DESC` 更新时间倒序（后端默认）、`SUBMIT_ASC` 提交时间正序、
   *   `APPLY_DATE_ASC` 与 OCCUPY_START_ASC 同义（保留兼容）
   */
  sort?: 'UPDATED_DESC' | 'SUBMIT_ASC' | 'APPLY_DATE_ASC' | 'OCCUPY_START_ASC' | 'OCCUPY_START_DESC'
  /**
   * 仅审批列表「待审批」档使用：隐藏申请时段已经结束的待审批 / 预审批单，
   * 过期的单子仍可在「全部」档查看；不传时行为与旧接口一致。
   */
  excludeExpiredPending?: boolean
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
      excludeExpiredPending: params.excludeExpiredPending,
    },
  })
}

/**
 * scope=MINE：强制只允许打开自己的单据（劳务端页面用），管理员也不会例外。
 * fromMap=true：从占道总图气泡进入详情，不按片区拦截（任何片区经理都能查看单据详情）。
 */
export function getApplication(id: string, scope?: ListScope, fromMap = false): Promise<ApplicationDetailVO> {
  const query: Record<string, string> = {}
  if (scope) query.scope = scope
  if (fromMap) query.from = 'map'
  return request<ApplicationDetailVO>(`/applications/${encodeURIComponent(id)}`, {
    query: Object.keys(query).length ? query : undefined,
  })
}

/**
 * 按 id 批量取单据详情：返回成功项与失败原因（单张失败不影响其它）。
 * 最多 100 个 id；单张的归属校验、错误码与 message 与 `getApplication` 一致。
 */
export function fetchApplicationBatch(ids: string[]): Promise<ApplicationBatchVO> {
  return request<ApplicationBatchVO>('/applications/batch', {
    query: { ids: ids.join(',') },
  })
}

/**
 * 按申请日期批量取开放单据详情（待审批 / 预审批 / 已审批，每天最多 50 条）。
 * 一次请求替代「按日查列表 → 逐单查详情」的 N+1，最多 14 个日期。
 */
export function fetchApplicationDayDetails(dates: string[]): Promise<ApplicationBatchVO> {
  return request<ApplicationBatchVO>('/applications/day-details', {
    query: { dates: dates.join(',') },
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

export function managerEdit(id: string, payload: Record<string, unknown>): Promise<ApplicationDetailVO> {
  return request<ApplicationDetailVO>(`/applications/${encodeURIComponent(id)}/manager-edit`, {
    method: 'PUT',
    body: payload,
  })
}

/**
 * 一键审批（占道总图，仅场保部）：按日期 + 时段只终审「预审批」单据，
 * 待审批等其它状态不参与。返回批成功的张数与逐张失败原因。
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

// ---------------- 工作台 / 冲突 ----------------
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

// ---------------- 地图 ----------------

/** 移动端「占道区域」选项：片区名称 / 颜色 / 区域道路范围（交界道路可归属多个区域） */
export function fetchMapDistricts(): Promise<MapDistrictVO[]> {
  return request<MapDistrictVO[]>('/map/districts')
}
