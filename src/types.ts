/**
 * 业务角色：劳务分包 / 片区经理 / 场保部；SUPER_ADMIN 为管理台专属超级管理员，
 * 只能从管理台独立登录页（/admin/login）登录，不参与业务端页面。
 */
export type Role = 'LABOR' | 'AREA_MANAGER' | 'MANAGER' | 'SUPER_ADMIN'

/** 占道方式：全幅 / 半幅 */
export type OccupyType = 'FULL' | 'HALF'

/**
 * 单据状态：草稿 / 待审批 / 预审批 / 已审批 / 已驳回（只有这五种，与后端 core.AppStatus 一一对应）。
 * 占道有没有结束属于时间判断，不再用状态表达。
 */
export type AppStatus = 'DRAFT' | 'PENDING' | 'SITE_PENDING' | 'APPROVED' | 'REJECTED'

export type VehicleType =
  | '汽车吊'
  | '天泵'
  | '随车吊'
  | '地泵'
  | '登高车'
  | '混凝土泵车'
  | '其他'
  | (string & {})

export type SafetyMeasure =
  | '交通警示标志'
  | '警戒线'
  | '指挥人员'
  | '夜间红灯'
  | '围栏栏杆'
  | '路锥'
  | '其他'

export type Purpose = '钢结构吊装' | '混凝土浇筑' | '构件卸车' | '材料堆放' | '其他'

export type FeatureType = 'ROAD' | 'ENTRANCE' | 'AREA' | 'FACILITY'

export type Source = 'LABOR' | 'MANAGER'

/** 总图着色语义 */
export type RoadTone = 'full' | 'half' | 'free' | 'conflict'

/** 内置图例形状：与后端 MapLegend / 地图点位符号 / PDF 图例一致 */
export type BuiltinLegendShape = 'square' | 'circle' | 'diamond' | 'triangle' | 'star' | 'target'

/** 图例形状：内置 6 种，或自定义形状编码 poly:<边数> / star:<角数>（数量 3~12） */
export type LegendShape = BuiltinLegendShape | `poly:${number}` | `star:${number}`

/** 图例类型：车辆图例（绑定车辆类型）/ 道路图例（绑定道路状态） */
export type LegendType = 'VEHICLE' | 'ROAD'

/** 道路图例绑定的道路状态（与 RoadTone 大写一一对应） */
export type RoadLegendTone = 'FULL' | 'HALF' | 'FREE' | 'CONFLICT'

/** 移动端使用的图例配置（GET /api/meta 下发，管理台可维护） */
export interface MapLegendConfig {
  id?: number
  legendType: LegendType
  name: string
  color: string
  shape: LegendShape
  /** 车辆图例绑定的车辆类型（道路图例为空串） */
  vehicleType: string
  /** 道路图例绑定的道路状态（车辆图例为空串） */
  roadTone: RoadLegendTone | ''
  description?: string
  sortNo?: number
  enabled?: boolean
}

export interface PolylineGeom {
  kind: 'polyline'
  points: [number, number][]
  lengthM: number
}

export interface PolygonGeom {
  kind: 'polygon'
  points: [number, number][]
}

export interface PointGeom {
  kind: 'point'
  x: number
  y: number
}

export type Geometry = PolylineGeom | PolygonGeom | PointGeom

/** 地图生成器输出的一个可交互要素。占道只绑定 ROAD 的 id，不绑定像素。 */
export interface MapFeature {
  id: string
  type: FeatureType
  name: string
  area: string
  geometry: Geometry
  props: {
    width?: number
    allowHalf?: boolean
    /** 兜底路名（原「场内道路 N」）绑定的建筑名；源系统自带路名的路段没有这个字段 */
    buildingName?: string
    /** 路名来源：source=源系统注记 / building=按最近建筑生成 / fallback=未绑定，保留兜底名 */
    nameSource?: 'source' | 'building' | 'fallback'
  }
}

export interface MapGeneratorOutput {
  version: string
  generator: string
  projectName: string
  updatedAt: string
  base: {
    kind: 'svg'
    viewBox: string
    /** 底图内容。Mock 阶段由加载器读入 SVG；真实接口可改为图片 URL。 */
    content: string
  }
  features: MapFeature[]
  /** 建筑名标签：锚点落在建筑内部，前端按固定屏幕字号绘制，缩放时不漂移 */
  labels?: MapLabel[]
}

export interface MapLabel {
  name: string
  /** 锚点（viewBox 坐标） */
  x: number
  y: number
  /** 建筑外接框宽高（viewBox 单位），用于判断排版空间 */
  w: number
  h: number
}

/** 路段上的一台车（车辆点位）：设计稿把车辆挂在路段下，各自带时段与占道方式 */
export interface RoadStop {
  id: string
  type: VehicleType | ''
  count: number
  startTime: string
  endTime: string
  occupyType: OccupyType
  /** 沿路段里程（米），决定地图上的车辆图元位置 */
  atM: number
  note?: string
}

export interface OccupySegment {
  featureId: string
  /** 后端回传的路段名：源系统道路与本地旧表都能给出，避免地图里查不到时退化成 id */
  roadName?: string
  rangeMode: 'ALL' | 'CUSTOM'
  startM: number
  endM: number
  occupyType: OccupyType
  /** 该路段上的车辆；旧的申请级单据没有这个字段 */
  stops?: RoadStop[]
}

export interface VehicleLine {
  type: VehicleType | ''
  count: number
  note?: string
  /** 下列字段来自「按路段录入」的车辆，旧数据都为空 */
  featureId?: string
  startTime?: string
  endTime?: string
  occupyType?: OccupyType
  atM?: number
}

export interface HistoryChange {
  field: string
  from: string
  to: string
}

export interface HistoryEntry {
  time: string
  operator: string
  action: string
  changes?: HistoryChange[]
}

export interface ApprovalInfo {
  approver: string
  dept: string
  time: string
  opinion: string
  action: 'APPROVE' | 'REJECT' | 'APPROVE_AFTER_EDIT' | 'CANCEL'
  adjustNote?: string
}

/** 后端按「角色 + 状态 + 归属」算好的按钮可用性，前端直接绑定 */
export interface ActionFlags {
  canWithdraw: boolean
  canResubmit: boolean
  canContinue: boolean
  canComplain: boolean
  canApprove: boolean
  canEdit: boolean
}

/** 冲突命中（与 utils/conflict 的 ConflictHit 同构，避免类型循环引用） */
export interface ConflictHitView {
  otherId: string
  featureId: string
  severity: 'SEVERE' | 'GENERAL'
  overlapMin: number
  otherUnit: string
  otherPurpose: string
  otherTime: string
  otherType: string
  selfTime: string
}

export interface Application {
  id: string
  code: string
  ownerId: string
  applicantUnit: string
  unitShort: string
  contact: string
  phone: string
  reason: string
  /** 占道区域（A/B/C/D 片区 id）：详情 / 审批详情在申请原因下展示；旧单据可能为空 */
  districtId?: number | null
  purpose: Purpose
  date: string
  /** 跨日时段的结束日期；旧接口没有该字段 */
  applyEndDate?: string
  startTime: string
  endTime: string
  defaultOccupy: OccupyType
  /**
   * 列表接口只返回摘要，没有 segments；详情接口才有。
   * 页面统一用 Application，靠下列摘要字段兜底展示。
   */
  segments: OccupySegment[]
  vehicles: VehicleLine[]
  safety: SafetyMeasure[]
  remark: string
  status: AppStatus
  source: Source
  createdAt: string
  updatedAt: string
  submittedAt?: string
  /** 片区经理审批（第一级） */
  areaApproval?: ApprovalInfo
  /** 场保部审批（第二级） */
  approval?: ApprovalInfo
  history: HistoryEntry[]
  /** 摘要字段：服务端已拼好的占道类型 / 道路名 / 时段文案 */
  occupyText?: string
  roadNamesText?: string
  slotText?: string
  statusLabel?: string
  statusSentence?: string
  conflict?: boolean
  conflictSeverity?: 'SEVERE' | 'GENERAL'
  conflicts?: ConflictHitView[]
  actions?: ActionFlags
}

export interface FormValue {
  /** 申请单位全称（账号单位，随单保存，审批详情 / 导出展示用） */
  applicantUnit: string
  /** 申请单位四字展示名（移动端申请页可修改，最多 4 个字，列表与气泡展示用） */
  unitShort: string
  /**
   * 占道区域（划片区管理中的 A/B/C/D 区 id）：新建申请时先选区域，
   * 进入「占道位置」只允许选择该区域范围内的道路（交界道路随区域归属可共用）。
   * null 表示尚未选择；仅用于移动端选路段过滤与草稿保存。
   */
  districtId: number | null
  contact: string
  phone: string
  reason: string
  purpose: Purpose | ''
  date: string
  /** 跨日时段的结束日期；空串表示当日单据 */
  endDate: string
  startTime: string
  endTime: string
  defaultOccupy: OccupyType | ''
  segments: OccupySegment[]
  vehicles: VehicleLine[]
  safety: SafetyMeasure[]
  remark: string
}

export interface DraftState {
  editingId?: string
  form: FormValue
}

/**
 * 管理端「编辑本单 → 选择占道位置」两个页面之间传的那份表单。
 *
 * 编辑本单页已经改成不再就地嵌选段地图，点「占道位置」整页跳去选段页，
 * 所以必要把当前表单（含还没保存的原因、措施等）带过去；`appId` 用来防止
 * 上一张单的草稿串到这一张上，`back` 让选段页知道该返回哪里（含 from=map）。
 */
export interface PickDraft {
  appId: string
  back: string
  form: FormValue
}

export interface UserProfile {
  id: string
  name: string
  unit: string
  /** 单位四字别名（来自 sys_user.unit_short，申请单与气泡展示用） */
  unitShort?: string
  phone: string
  title: string
  account?: string
  role?: Role
}

/** 服务端下发的业务字典与规则（GET /api/meta） */
export interface MetaData {
  purposes: string[]
  vehicleTypes: string[]
  safetyMeasures: string[]
  rejectPresets: string[]
  occupyTypes: { value: OccupyType; label: string }[]
  statuses: { value: AppStatus; label: string }[]
  maxSegments: number
  maxSubmitSegments: number
  minSegmentMeters: number
  maxPhotos: number
  conflictOverlapMinutes: number
  deadline: string
  /** 启用中的图例配置（车辆图例 + 道路图例），驱动移动端图例与点位样式 */
  legends: MapLegendConfig[]
}

export const VEHICLE_TYPES: VehicleType[] = ['汽车吊', '天泵', '随车吊', '地泵', '登高车', '其他']

export const SAFETY_OPTIONS: SafetyMeasure[] = [
  '交通警示标志',
  '警戒线',
  '指挥人员',
  '夜间红灯',
  '围栏栏杆',
  '路锥',
  '其他',
]

export const PURPOSES: Purpose[] = ['钢结构吊装', '混凝土浇筑', '构件卸车', '材料堆放', '其他']

export const REJECT_PRESETS = ['时段不合适', '路段已被占用', '用途与总平面冲突', '资料不全']

export const ROAD_HEX: Record<RoadTone, string> = {
  full: '#E23B3B',
  half: '#F0B429',
  free: '#2FA36B',
  conflict: '#7A45D6',
}

export const DEVICE_COLORS: Record<string, string> = {
  汽车吊: '#1D4ED8',
  // 天泵 / 登高车改用冷色系（天蓝 / 品红），避开道路图例的红 / 黄 / 绿，避免和路况色混淆
  天泵: '#0284C7',
  随车吊: '#059669',
  地泵: '#7C3AED',
  登高车: '#C026D3',
  // 历史单据里出现过的类型，保留配色
  混凝土泵车: '#C4476A',
  其他: '#6B7785',
}
