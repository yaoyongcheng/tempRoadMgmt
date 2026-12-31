import { API_BASE, ApiError, authHeader, request } from './http'
import type {
  AccountAuthorizationVO,
  AdminAccountVO,
  AdminMapConfigVO,
  AdminMapSyncResultVO,
  AdminMapVersionVO,
  DistrictRoadSplitResultVO,
  LegendOptionsVO,
  MapEditorLaunchVO,
  MapLegendVO,
  MapSyncRecordVO,
  PageResult,
  PermissionConfigVO,
  ProcessNodeVO,
  RoadDistrictVO,
  RoleVO,
} from './vo'

/** 管理员桌面管理台接口（仅超级管理员 SUPER_ADMIN 可访问，后端统一返回 403 给其它角色） */

export interface AdminAccountQuery {
  keyword?: string
  role?: string
  /** 按生效基础角色筛选（自定义角色按基础角色归类） */
  baseRole?: string
  enabled?: boolean
  page?: number
  size?: number
}

export function listAdminAccounts(params: AdminAccountQuery = {}): Promise<PageResult<AdminAccountVO>> {
  return request<PageResult<AdminAccountVO>>('/admin/accounts', {
    query: {
      keyword: params.keyword,
      role: params.role,
      baseRole: params.baseRole,
      enabled: params.enabled,
      page: params.page ?? 0,
      size: params.size ?? 10,
    },
  })
}

export interface AdminAccountCreatePayload {
  account: string
  password: string
  name: string
  unit: string
  phone: string
  title: string
  role: string
  enabled?: boolean
}

export interface AdminAccountUpdatePayload {
  account: string
  name: string
  unit: string
  phone: string
  title: string
  role: string
  newPassword?: string
}

export function createAdminAccount(payload: AdminAccountCreatePayload): Promise<AdminAccountVO> {
  return request<AdminAccountVO>('/admin/accounts', { method: 'POST', body: payload })
}

export function updateAdminAccount(
  id: number,
  payload: AdminAccountUpdatePayload,
): Promise<AdminAccountVO> {
  return request<AdminAccountVO>(`/admin/accounts/${id}`, { method: 'PUT', body: payload })
}

export function setAdminAccountStatus(id: number, enabled: boolean): Promise<AdminAccountVO> {
  return request<AdminAccountVO>(`/admin/accounts/${id}/status`, {
    method: 'POST',
    body: { enabled },
  })
}

export function deleteAdminAccount(id: number): Promise<null> {
  return request<null>(`/admin/accounts/${id}`, { method: 'DELETE' })
}

// ---------------- 权限管理 ----------------

export function fetchPermissionConfig(): Promise<PermissionConfigVO> {
  return request<PermissionConfigVO>('/admin/permissions')
}

export function fetchAdminRoles(): Promise<RoleVO[]> {
  return request<RoleVO[]>('/admin/roles')
}

export interface RoleCreatePayload {
  code: string
  name: string
  description: string
  baseRole: string
  copyFrom?: string
}

export function createAdminRole(payload: RoleCreatePayload): Promise<RoleVO> {
  return request<RoleVO>('/admin/roles', { method: 'POST', body: payload })
}

export function deleteAdminRole(roleCode: string): Promise<null> {
  return request<null>(`/admin/roles/${encodeURIComponent(roleCode)}`, { method: 'DELETE' })
}

export function updateRolePermissions(roleCode: string, permissionCodes: string[]): Promise<RoleVO> {
  return request<RoleVO>(`/admin/roles/${encodeURIComponent(roleCode)}/permissions`, {
    method: 'PUT',
    body: { permissionCodes },
  })
}

export function fetchAuthorizations(keyword = ''): Promise<AccountAuthorizationVO[]> {
  return request<AccountAuthorizationVO[]>('/admin/authorizations', {
    query: { keyword: keyword.trim() || undefined },
  })
}

export function updateAccountPermissions(
  id: number,
  permissionCodes: string[],
): Promise<AccountAuthorizationVO> {
  return request<AccountAuthorizationVO>(`/admin/accounts/${id}/permissions`, {
    method: 'PUT',
    body: { permissionCodes },
  })
}

// ---------------- 申请流程节点 ----------------

export interface ProcessNodeSavePayload {
  name: string
  nodeType?: string
  roleCode: string
  description: string
  enabled?: boolean
  /** 审批前状态（提交节点为提交前状态），不传表示保持原配置/按节点类型取默认值 */
  beforeStatus?: string
  /** 审批通过后状态（提交节点为提交后状态） */
  approveStatus?: string
  /** 驳回后状态 */
  rejectStatus?: string
}

export function fetchProcessNodes(): Promise<ProcessNodeVO[]> {
  return request<ProcessNodeVO[]>('/admin/flow/nodes')
}

export function createProcessNode(payload: ProcessNodeSavePayload): Promise<ProcessNodeVO> {
  return request<ProcessNodeVO>('/admin/flow/nodes', { method: 'POST', body: payload })
}

export function updateProcessNode(
  id: number,
  payload: ProcessNodeSavePayload,
): Promise<ProcessNodeVO> {
  return request<ProcessNodeVO>(`/admin/flow/nodes/${id}`, { method: 'PUT', body: payload })
}

export function setProcessNodeStatus(id: number, enabled: boolean): Promise<ProcessNodeVO> {
  return request<ProcessNodeVO>(`/admin/flow/nodes/${id}/status`, {
    method: 'POST',
    body: { enabled },
  })
}

export function deleteProcessNode(id: number): Promise<null> {
  return request<null>(`/admin/flow/nodes/${id}`, { method: 'DELETE' })
}

export function reorderProcessNodes(ids: number[]): Promise<ProcessNodeVO[]> {
  return request<ProcessNodeVO[]>('/admin/flow/nodes/reorder', {
    method: 'POST',
    body: { ids },
  })
}

// ---------------- 地图管理 ----------------

export function fetchAdminMapConfig(): Promise<AdminMapConfigVO> {
  return request<AdminMapConfigVO>('/admin/maps')
}

export function fetchAdminMapVersions(): Promise<AdminMapVersionVO[]> {
  return request<AdminMapVersionVO[]>('/admin/maps/versions')
}

/** 指定地图版本快照的预览图（二进制，走 blob 取回后生成临时地址展示） */
export async function fetchAdminMapVersionPicture(snapshotId: number): Promise<Blob> {
  const response = await fetch(`${API_BASE}/admin/maps/versions/${snapshotId}/picture`, {
    headers: { ...authHeader() },
  })
  if (!response.ok) {
    let message = ''
    try {
      const payload = (await response.json()) as { message?: string }
      message = payload?.message || ''
    } catch {
      /* 非 JSON 错误体，按状态码兜底 */
    }
    throw new ApiError(
      message || (response.status === 404 ? '该版本没有预览图' : '预览图加载失败，请稍后重试'),
      'HTTP_ERROR',
      response.status,
    )
  }
  const type = response.headers.get('Content-Type') || ''
  if (type.includes('application/json')) {
    throw new ApiError('该版本没有预览图', 'HTTP_ERROR', response.status)
  }
  return response.blob()
}

export function fetchAdminMapUpdates(page = 0, size = 10): Promise<PageResult<MapSyncRecordVO>> {
  return request<PageResult<MapSyncRecordVO>>('/admin/maps/updates', {
    query: { page, size },
  })
}

export function syncAdminMap(): Promise<AdminMapSyncResultVO> {
  return request<AdminMapSyncResultVO>('/admin/maps/sync', { method: 'POST', timeout: 120_000 })
}

// ---------------- 地图道路划片区管理 ----------------

export interface AdminDistrictQuery {
  keyword?: string
  accountId?: number
  page?: number
  size?: number
}

export interface RoadDistrictSavePayload {
  name: string
  description: string
  color: string
  /** 不传（undefined）表示保持原绑定不变；传 [] 表示清空 */
  roadIds?: string[]
  accountIds?: number[]
}

export function listAdminDistricts(
  params: AdminDistrictQuery = {},
): Promise<PageResult<RoadDistrictVO>> {
  return request<PageResult<RoadDistrictVO>>('/admin/districts', {
    query: {
      keyword: params.keyword?.trim() || undefined,
      accountId: params.accountId,
      page: params.page ?? 0,
      size: params.size ?? 20,
    },
  })
}

export function fetchAdminDistrict(id: number): Promise<RoadDistrictVO> {
  return request<RoadDistrictVO>(`/admin/districts/${id}`)
}

export function createAdminDistrict(payload: RoadDistrictSavePayload): Promise<RoadDistrictVO> {
  return request<RoadDistrictVO>('/admin/districts', { method: 'POST', body: payload })
}

export function updateAdminDistrict(
  id: number,
  payload: RoadDistrictSavePayload,
): Promise<RoadDistrictVO> {
  return request<RoadDistrictVO>(`/admin/districts/${id}`, { method: 'PUT', body: payload })
}

export function deleteAdminDistrict(id: number): Promise<null> {
  return request<null>(`/admin/districts/${id}`, { method: 'DELETE' })
}

export function updateAdminDistrictRoads(id: number, roadIds: string[]): Promise<RoadDistrictVO> {
  return request<RoadDistrictVO>(`/admin/districts/${id}/roads`, {
    method: 'PUT',
    body: { roadIds },
  })
}

export interface DistrictRoadSplitPayload {
  featureId: string
  /** 点击位置（项目地图原始坐标） */
  x: number
  y: number
  /** 划入当前片区的半段：before=道路起点到点击处，after=点击处到道路终点 */
  take: 'before' | 'after'
}

/** 手动分段：在点击位置把一条道路打断为两段，把其中一段划入当前片区（名称保持不变） */
export function splitAdminDistrictRoad(
  id: number,
  payload: DistrictRoadSplitPayload,
): Promise<DistrictRoadSplitResultVO> {
  return request<DistrictRoadSplitResultVO>(`/admin/districts/${id}/roads/split`, {
    method: 'POST',
    body: payload,
  })
}

export function updateAdminDistrictAccounts(
  id: number,
  accountIds: number[],
): Promise<RoadDistrictVO> {
  return request<RoadDistrictVO>(`/admin/districts/${id}/accounts`, {
    method: 'PUT',
    body: { accountIds },
  })
}

export function addAdminDistrictAccount(id: number, accountId: number): Promise<RoadDistrictVO> {
  return request<RoadDistrictVO>(`/admin/districts/${id}/accounts`, {
    method: 'POST',
    body: { accountId },
  })
}

export function removeAdminDistrictAccount(
  id: number,
  accountId: number,
): Promise<RoadDistrictVO> {
  return request<RoadDistrictVO>(`/admin/districts/${id}/accounts/${accountId}`, {
    method: 'DELETE',
  })
}

// ---------------- 地图图例管理 ----------------

export interface AdminLegendQuery {
  keyword?: string
  vehicleType?: string
  legendType?: string
  enabled?: boolean
  page?: number
  size?: number
}

export interface MapLegendSavePayload {
  legendType: string
  name: string
  color: string
  shape: string
  vehicleType: string
  roadTone: string
  description: string
  enabled?: boolean
}

export function listAdminLegends(
  params: AdminLegendQuery = {},
): Promise<PageResult<MapLegendVO>> {
  return request<PageResult<MapLegendVO>>('/admin/legends', {
    query: {
      keyword: params.keyword?.trim() || undefined,
      vehicleType: params.vehicleType || undefined,
      legendType: params.legendType || undefined,
      enabled: params.enabled,
      page: params.page ?? 0,
      size: params.size ?? 100,
    },
  })
}

/** 图例表单可选项目录：内置车辆类型 / 形状 + 现有图例中用过的自定义项 */
export function fetchAdminLegendOptions(): Promise<LegendOptionsVO> {
  return request<LegendOptionsVO>('/admin/legends/options')
}

export function createAdminLegend(payload: MapLegendSavePayload): Promise<MapLegendVO> {
  return request<MapLegendVO>('/admin/legends', { method: 'POST', body: payload })
}

export function updateAdminLegend(
  id: number,
  payload: MapLegendSavePayload,
): Promise<MapLegendVO> {
  return request<MapLegendVO>(`/admin/legends/${id}`, { method: 'PUT', body: payload })
}

export function setAdminLegendStatus(id: number, enabled: boolean): Promise<MapLegendVO> {
  return request<MapLegendVO>(`/admin/legends/${id}/status`, {
    method: 'POST',
    body: { enabled },
  })
}

export function deleteAdminLegend(id: number): Promise<null> {
  return request<null>(`/admin/legends/${id}`, { method: 'DELETE' })
}

// ---------------- 地图编辑器（工地数字地图管理云平台） ----------------

/** 获取编辑器免登录会话；桥接页写入编辑器本地会话后跳转到 entry。 */
export function launchAdminMapEditor(): Promise<MapEditorLaunchVO> {
  return request<MapEditorLaunchVO>('/admin/map-editor/launch')
}
