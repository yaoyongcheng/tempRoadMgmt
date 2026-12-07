import type {
  ActionFlags,
  AppStatus,
  ComplaintStatus,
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
  count: number
  note?: string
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

export interface ComplaintReplyVO {
  operator: string
  dept: string
  time: string
  opinion: string
}

export interface ComplaintVO {
  id: number
  applicationId: number
  appCode: string
  applicantUnit: string
  contact: string
  phone: string
  roadText: string
  date: string
  startTime: string
  endTime: string
  reason: string
  photos: string[]
  status: ComplaintStatus
  statusLabel: string
  createdAt: string
  reply?: ComplaintReplyVO
}

export interface ApplicationSummaryVO {
  id: number
  code: string
  status: AppStatus
  statusLabel: string
  source: Source
  sourceLabel: string
  occupyType: string
  occupyText: string
  roadNames: string
  applyDate: string
  startTime: string
  endTime: string
  slotText: string
  applicantUnit: string
  unitShort: string
  contact: string
  phone: string
  purpose: string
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
  complaints: ComplaintVO[]
  conflicts: ConflictHitVO[]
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
  contact: string
  phone: string
  purpose: string
  occupyType: string
  occupyText: string
  time: string
  vehicles: string[]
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
  summary: { total: number; full: number; half: number; conflict: number }
  roads: OverviewRoadVO[]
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

export type MetaVO = MetaData
