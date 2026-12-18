import type {
  ActionFlags,
  AppStatus,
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
