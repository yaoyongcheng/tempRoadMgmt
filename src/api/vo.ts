import type {
  ActionFlags,
  AppStatus,
  LegendShape,
  MetaData,
  OccupyType,
  Role,
  Source,
} from '@/types'

/** 与后端 VO 一一对应的原始结构（只声明前端实际用到的字段） */

export interface UserVO {
  id: number
  account: string
  name: string
  unit: string
  unitShort: string
  phone: string
  title: string
  role: Role
  roleLabel: string
}

export interface LoginVO {
  tokenType: string
  accessToken: string
  refreshToken: string
  expiresIn: number
  user: UserVO
}

export interface PageResult<T> {
  items: T[]
  page: number
  size: number
  total: number
  totalPages: number
  hasNext: boolean
}

export interface SegmentVO {
  featureId: string
  roadName: string
  area: string
  roadLengthM: number
  rangeMode: 'ALL' | 'CUSTOM'
  startM: number
  endM: number
  occupyType: OccupyType
  occupyText: string
  chainageText: string
}

export interface VehicleVO {
  type: string
  /** 车辆所属路段；旧数据为空表示申请级车辆 */
  featureId?: string
  count: number
  note?: string
  startTime?: string
  endTime?: string
  occupyType?: string
  occupyText?: string
  atM?: number
  displayText: string
}

export interface HistoryChangeVO {
  field: string
  from: string
  to: string
}

export interface HistoryVO {
  time: string
  operator: string
  action: string
  changes?: HistoryChangeVO[]
}

export interface ApprovalVO {
  approverId?: number
  approver: string
  dept: string
  time: string
  opinion: string
  action: 'APPROVE' | 'REJECT' | 'APPROVE_AFTER_EDIT' | 'CANCEL'
  actionText: string
  adjustNote?: string
}

export interface ConflictHitVO {
  otherId: number
  otherCode: string
  featureId: string
  roadName: string
  severity: 'SEVERE' | 'GENERAL'
  severityLabel: string
  overlapMinutes: number
  otherUnit: string
  otherPurpose: string
  otherTime: string
  otherType: string
  selfTime: string
}

export interface ApplicationSummaryVO {
  id: number
  /** 归属账号，前端用于二次校验「只展示自己的单据」 */
  ownerId?: number
  code: string
  status: AppStatus
  statusLabel: string
  source: Source
  sourceLabel: string
  occupyType: string
  occupyText: string
  roadNames: string
  applyDate: string
  applyEndDate?: string
  startTime: string
  endTime: string
  slotText: string
  applicantUnit: string
  unitShort: string
  contact: string
  phone: string
  purpose: string
  /** 列表卡片展示用：原因 + 路段 + 车辆（与详情同构，省去逐单请求详情） */
  reason: string
  segments: SegmentVO[]
  vehicles: VehicleVO[]
  submittedAt?: string
  createdAt: string
  updatedAt: string
  conflict?: boolean
  conflictSeverity?: 'SEVERE' | 'GENERAL'
}

export interface ApplicationDetailVO extends ApplicationSummaryVO {
  statusSentence: string
  ownerId: number
  reason: string
  /** 占道区域（A/B/C/D 片区 id） */
  districtId?: number | null
  defaultOccupy: OccupyType
  defaultOccupyText: string
  remark?: string | null
  segments: SegmentVO[]
  vehicles: VehicleVO[]
  safety: string[]
  history: HistoryVO[]
  conflicts: ConflictHitVO[]
  areaApproval?: ApprovalVO | null
  approval?: ApprovalVO | null
  actions: ActionFlags
}

export interface ConflictGroupVO {
  key: string
  date: string
  featureId: string
  roadName: string
  severity: 'SEVERE' | 'GENERAL'
  severityLabel: string
  overlapText: string
  applications: ApplicationSummaryVO[]
}

export interface WorkbenchSummaryVO {
  pendingCount: number
  conflictCount: number
  approvedToday: number
  approvedTomorrow: number
}

export interface MeetingVO {
  date: string
  meetingWindow: string
  pendingCount: number
  conflictCount: number
  groups: ConflictGroupVO[]
}

export interface MeetingResultVO {
  date: string
  approvedCount: number
  conflictCount: number
  message: string
}

export interface OverviewApplicationVO {
  id: number
  code: string
  applicantUnit: string
  /** 单位四字别名（展示 / 导出用，不覆盖 applicantUnit 全称） */
  unitShort: string
  contact: string
  phone: string
  purpose: string
  reason?: string
  occupyType: string
  occupyText: string
  time: string
  vehicles: string[]
  /**
   * 单据自己的申请时段：周期起点与结束日。
   * 由服务端直接给，前端不再按「钟点是否 ≥18:00」反推日期（老单据会被算错一天）。
   */
  applyDate?: string
  applyEndDate?: string | null
  /** 这条路上的里程段与该路段上的车辆点位（抽屉卡片按「路段 + 车辆行」渲染） */
  rangeMode?: string
  startM?: number
  endM?: number
  stops?: {
    type: string
    count: number
    atM?: number
    startTime: string
    endTime: string
    occupyType: OccupyType
  }[]
  status: AppStatus
  statusLabel: string
  conflict?: boolean
}

export interface OverviewRoadVO {
  featureId: string
  name: string
  area: string
  tone: 'full' | 'half' | 'free' | 'conflict'
  toneLabel: string
  roadLengthM: number
  applications: OverviewApplicationVO[]
}

export interface OverviewVO {
  date: string
  startTime: string
  endTime: string
  periodLabel: string
  periodText: string
  /**
   * total/full/half/conflict 只统计图上画出来的路段（预审批 + 已审批）；
   * pending / sitePending 是没上图的两段待审批张数，只给「一键审批」提示用。
   */
  summary: {
    total: number
    full: number
    half: number
    conflict: number
    pending?: number
    sitePending?: number
  }
  roads: OverviewRoadVO[]
}

/** 实时地图点位：此刻正在占道 / 30 分钟内即将占道的一台车（无车辆时为一段占道路段），带里程点位 */
export interface LivePointVO {
  key: string
  appId: number
  code: string
  featureId: string
  roadName: string
  atM: number
  vehicleType: string
  quantity: number
  occupyType: OccupyType | string
  startTime: string
  endTime: string
  /** ACTIVE=正在占道；UPCOMING=30 分钟内即将占道（旧接口可能缺省，前端可按起止时刻兜底推算） */
  phase?: 'ACTIVE' | 'UPCOMING'
  /** 点位时段的绝对起止时刻（本地时间，无时区）：倒计时直接按它与当前时刻算 */
  startAt?: string
  endAt?: string
  date: string
  endDate?: string
  applicantUnit: string
  unitShort: string
  status: AppStatus
  statusLabel: string
}

/** 实时地图路段着色：只回有占道的路段 */
export interface LiveRoadVO {
  featureId: string
  name: string
  tone: 'full' | 'half' | 'free' | 'conflict'
}

export interface LiveMapVO {
  now: string
  date: string
  points: LivePointVO[]
  roads: LiveRoadVO[]
  fullCount: number
  halfCount: number
  roadCount: number
  /** 当前地图快照的同步时间（与 /map/site 的 updatedAt 同值），用于检测管理台是否刚更新了地图 */
  mapUpdatedAt?: string
}

/** 当前地图快照版本（GET /api/map/version） */
export interface MapVersionVO {
  snapshotId: number
  updatedAt?: string
}

export interface SiteMapVO {
  version: string
  generator: string
  projectName: string
  updatedAt: string
  base: { kind: 'svg'; viewBox: string; content: string }
  features: unknown[]
  /** 建筑名标签：锚点在建筑内部，画布按固定屏幕字号绘制 */
  labels?: { name: string; x: number; y: number; w: number; h: number }[]
}

/** 地图资源快照概要（同步接口 / 状态查询） */
export interface MapSnapshotVO {
  id: number
  systemCode: string
  projectId: string
  versionId: number
  versionName: string | null
  versionDesc: string | null
  sourceUpdatedAt: string | null
  fetchedAt: string
  viewWidth: number
  viewHeight: number
  polygonCount: number
  lineCount: number
  pointCount: number
  roadCount: number
  pictureName: string | null
  pictureBytes: number | null
}

/** 总图首屏批量接口（GET /api/map/overview-bundle）：三个字段分别与旧接口 data 同构 */
export interface OverviewBundleVO {
  overview: OverviewVO
  site: SiteMapVO
  meta: MetaVO
}

/** 批量查询中单张单据失败的原因（code / message 与单查接口一致） */
export interface ApplicationBatchFailureVO {
  id: number
  code: string
  message: string
}

/** 批量取单据详情（GET /api/applications/batch、/api/applications/day-details） */
export interface ApplicationBatchVO {
  items: ApplicationDetailVO[]
  failed: ApplicationBatchFailureVO[]
}

export type MetaVO = MetaData

/** 当前用户最近使用的申请原因（最新在前，最多 5 条） */
export interface ReasonHistoryVO {
  items: string[]
}

/* ----------------------- 管理员桌面管理台 ----------------------- */

export interface AdminAccountVO {
  id: number
  account: string
  name: string
  unit: string
  unitShort: string
  phone: string
  title: string
  role: string
  roleLabel: string
  /** 生效的基础角色（自定义角色按其基础角色运行登录与审批） */
  baseRole: string
  enabled: boolean
  createdAt?: string
  updatedAt?: string
}

export interface PermissionVO {
  code: string
  module: string
  moduleName: string
  name: string
  description: string
  sortNo: number
}

export interface RoleVO {
  code: string
  name: string
  description: string
  /** 基础角色：决定登录入口与审批口径（内置角色为自身） */
  baseRole: string
  baseRoleLabel: string
  builtin: boolean
  enabled: boolean
  sortNo: number
  permissions: string[]
}

/** 权限目录树节点类型：端 → 模块（一级页面）→ 页面 / 功能分区 → 权限项 */
export type PermissionNodeType = 'scope' | 'module' | 'page' | 'permission'

export interface PermissionNodeVO {
  key: string
  label: string
  nodeType: PermissionNodeType
  /** 所属端：mobile 移动端 / admin 管理端 / other 未归类 */
  scope: string
  /** 对应页面路由（多个用顿号分隔） */
  path?: string
  description?: string
  /** 仅权限项叶子节点有值：sys_permission.code */
  permissionCode?: string
  children?: PermissionNodeVO[]
}

export interface PermissionConfigVO {
  /** 扁平权限项（兼容既有按权限码工作的调用） */
  permissions: PermissionVO[]
  /** 权限目录树：按移动端 / 管理端划分，按页面层级逐级组织 */
  tree: PermissionNodeVO[]
  roles: RoleVO[]
}

export interface AccountAuthorizationVO {
  account: AdminAccountVO
  rolePermissions: string[]
  grantedPermissions: string[]
  effectivePermissions: string[]
}

export interface ProcessNodeVO {
  id: number
  nodeKey: string
  name: string
  nodeType: 'SUBMIT' | 'APPROVAL' | 'NOTIFY' | string
  nodeTypeLabel: string
  /** 审批前状态（提交节点为提交前状态） */
  beforeStatus: string
  beforeStatusLabel: string
  /** 审批通过后状态（提交节点为提交后状态） */
  approveStatus: string
  approveStatusLabel: string
  /** 驳回后状态 */
  rejectStatus: string
  rejectStatusLabel: string
  roleCode: string
  roleLabel: string
  description: string
  enabled: boolean
  builtin: boolean
  sortNo: number
  createdAt?: string
  updatedAt?: string
}

export interface MapSyncRecordVO {
  id: number
  systemCode: string
  status: 'SUCCESS' | 'FAILED' | string
  statusLabel: string
  versionId?: number
  versionName?: string
  snapshotId?: number
  operatorName: string
  message: string
  durationMs: number
  startedAt: string
  finishedAt?: string
}

export interface AdminMapConfigVO {
  systemCode: string
  projectId: string
  versionId: number
  apiBase: string
  cacheSeconds: number
  failureCooldownSeconds: number
  totalVersions: number
  current?: MapSnapshotVO
  lastSync?: MapSyncRecordVO
}

export interface AdminMapVersionVO {
  id: number
  systemCode: string
  projectId: string
  versionId: number
  versionName?: string
  versionDesc?: string
  sourceUpdatedAt?: string
  fetchedAt?: string
  viewWidth: number
  viewHeight: number
  polygonCount: number
  lineCount: number
  pointCount: number
  roadCount: number
  current: boolean
  pictureName?: string
  pictureBytes?: number
}

export interface AdminMapSyncResultVO {
  snapshot?: MapSnapshotVO
  record: MapSyncRecordVO
}

/** 片区内的一条道路（名称取 road 表；缺失时前端回退 featureId 展示） */
export interface DistrictRoadVO {
  featureId: string
  name: string
  area: string
}

/** 移动端「占道区域」可选项：片区名称 / 地图标识色 / 区域道路范围 */
export interface MapDistrictVO {
  id: number
  name: string
  color: string
  roadIds: string[]
  roadCount: number
}

/** 片区绑定的片区经理账号摘要 */
export interface DistrictAccountVO {
  id: number
  account: string
  name: string
  role: string
  roleLabel: string
  baseRole: string
  enabled: boolean
}

/** 地图道路划片区：片区信息 + 道路范围 + 绑定账号 */
export interface RoadDistrictVO {
  id: number
  name: string
  description: string
  color: string
  /** 片区边界多边形（地图坐标）；地图更新后后端按它重算片区道路范围 */
  regionPoints?: [number, number][]
  roadIds: string[]
  roads: DistrictRoadVO[]
  accountIds: number[]
  accounts: DistrictAccountVO[]
  roadCount: number
  accountCount: number
  createdAt?: string
  updatedAt?: string
}

/** 手动分段后生成的其中一段道路（名称与原道路一致） */
export interface DistrictRoadSplitSegmentVO {
  featureId: string
  name: string
  lengthM: number
  segmentNo: number
}

/** 手动分段结果：原路段在点击位置被打断为两段（名称保持不变） */
export interface DistrictRoadSplitVO {
  parentFeatureId: string
  name: string
  segments: DistrictRoadSplitSegmentVO[]
  /** 划入当前片区的分段 id */
  takenFeatureId: string
  /** 留在原片区的分段 id */
  keptFeatureId: string
}

/** 手动分段接口返回：分段结果 + 当前片区最新道路范围 */
export interface DistrictRoadSplitResultVO {
  district: RoadDistrictVO
  split: DistrictRoadSplitVO
}

/** 图例形状可选项（内置项 + 现有图例中使用过的自定义形状） */
export interface LegendShapeOptionVO {
  value: LegendShape
  label: string
  custom?: boolean
}

/** 图例管理可选项目录（内置项 + 现有图例中使用过的自定义项） */
export interface LegendOptionsVO {
  vehicleTypes: string[]
  shapes: LegendShapeOptionVO[]
  colors: string[]
}

/** 图例配置（管理台列表 / 移动端字典共用） */
export interface MapLegendVO {
  id: number
  legendType: 'VEHICLE' | 'ROAD' | string
  legendTypeLabel: string
  name: string
  color: string
  shape: LegendShape
  shapeLabel: string
  /** 车辆图例绑定的车辆类型（自定义类型也在这里，管理台展示与筛选按它匹配） */
  vehicleType: string
  /** 道路图例绑定的道路状态（车辆图例为空串） */
  roadTone: string
  roadToneLabel: string
  description: string
  sortNo: number
  enabled: boolean
  createdAt?: string
  updatedAt?: string
}

/** 地图编辑器（工地数字地图管理云平台）免登录会话 */
export interface MapEditorRoleVO {
  id: number
  roleName: string
  roleId: string
}

export interface MapEditorUserInfoVO {
  userId: string
  userName: string
  gender: string
  email: string
  avatar: string
  phone: string
  accountType: string
  status: number
  companyId: string
  organization: string
  lastLoginTime: string
  createdAt: string
  role: MapEditorRoleVO
  orgId?: number
}

export interface MapEditorLaunchVO {
  /** 跳转落地的同源路径，例如 /map-editor/map-locator */
  entry: string
  token: string
  tokenExpiresAt: number
  userInfo: MapEditorUserInfoVO
  permissions: string[]
}

/** 项目配置（GET /api/projects）：管理台名称与移动端名称可不同 */
export interface ProjectVO {
  code: string
  name: string
  adminName: string
  mobileName: string
  default: boolean
  mobileKey: string
  mobileEnabled: boolean
  mobileEntry?: string
  disabledModules: string[]
}

export interface ProjectListVO {
  defaultProject: string
  projects: ProjectVO[]
}

/** 当前用户申请表单历史填写记录（模糊匹配候选项，最新在前） */
export interface ApplicationFieldHistoryVO {
  unitShorts: string[]
  applicantUnits: string[]
  contacts: string[]
  phones: string[]
}
