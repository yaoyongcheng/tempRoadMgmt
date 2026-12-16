import type {
  AppStatus,
  Application,
  FormValue,
  MapFeature,
  OccupySegment,
  OccupyType,
  VehicleLine,
} from '@/types'

/** 里程桩号：K0+045 */
export function chainage(m: number): string {
  const safe = Math.max(0, Math.round(m))
  const km = Math.floor(safe / 1000)
  const rest = safe % 1000
  return `K${km}+${String(rest).padStart(3, '0')}`
}

export function roadLengthM(feature: MapFeature | undefined): number {
  if (!feature || feature.geometry.kind !== 'polyline') return 0
  return feature.geometry.lengthM
}

export function segmentText(seg: OccupySegment, features: MapFeature[]): string {
  // 以地图数据为准：草稿里可能存着改名前的老路名（「场内道路 4525」），
  // 地图要素的 name 才是当前生效的命名（源系统注记 / 绑定建筑）
  const feature = features.find((item) => item.id === seg.featureId)
  const name = feature?.name || seg.roadName || `未知道路 ${seg.featureId}`
  const len = Math.max(0, seg.endM - seg.startM)
  return `${name} ${chainage(seg.startM)}～${chainage(seg.endM)} 约 ${len}m`
}

export function occupyText(type: OccupyType | ''): string {
  if (type === 'FULL') return '全占'
  if (type === 'HALF') return '半占'
  return '未选'
}

/**
 * 占道方式（全幅 / 半幅）：占道汇总行、地图气泡用这个词，与设计稿一致。
 * 「占道类型」这类字段仍用 `occupyText` 的全占 / 半占，不改既有文案。
 */
export function occupyWidthText(type: OccupyType | ''): string {
  if (type === 'FULL') return '全幅'
  if (type === 'HALF') return '半幅'
  return '未选'
}

export function segmentOccupySummary(segments: OccupySegment[]): string {
  if (!segments.length) return '未选路段'
  const kinds = new Set(segments.map((seg) => seg.occupyType))
  if (kinds.size === 1) return occupyText(segments[0].occupyType)
  return '全占/半占'
}

export function vehicleText(line: VehicleLine): string {
  if (!line.type) return ''
  const name = line.type === '其他' && line.note ? line.note : line.type
  return `${name}×${line.count}`
}

export function vehiclesText(lines: VehicleLine[]): string {
  return lines.map(vehicleText).filter(Boolean).join('、') || '未填'
}

export function roadNames(segments: OccupySegment[], features: MapFeature[]): string {
  if (!segments.length) return '未选路段'
  return segments
    .map((seg) => features.find((item) => item.id === seg.featureId)?.name ?? seg.featureId)
    .join('、')
}

export function timeRangeText(app: Pick<Application | FormValue, 'startTime' | 'endTime'>): string {
  return `${app.startTime}–${app.endTime}`
}

const SHORT_TABLE: [string, string][] = [
  ['中建三局钢构', '钢构'],
  ['中建三局安装', '安装'],
  ['中建三局', '三局'],
  ['浙江建工', '浙建'],
  ['上海宝冶', '宝冶'],
  ['江苏南通', '南通'],
  ['华西屋面', '华西'],
  ['广东电白', '电白'],
  ['安徽送变电', '送变电'],
  ['场保部', '场保'],
]

export function guessShort(unit: string): string {
  for (const [key, value] of SHORT_TABLE) {
    if (unit.includes(key)) return value
  }
  return unit.replace(/\s/g, '').slice(0, 2) || '单位'
}

/**
 * 展示 / 导出统一使用申请单位的四字别名（后端持久化在 unit_short）。
 * 老数据没有别名时退回完整名称；编辑表单仍绑定 applicantUnit 全称，不会被别名覆盖。
 */
export function unitAlias(app: { unitShort?: string; applicantUnit?: string } | null | undefined): string {
  return (app?.unitShort || '').trim() || (app?.applicantUnit || '').trim()
}

/**
 * 审批详情 / 审批列表 / 详情导出 PDF 等「申请单位」字段使用完整单位名称（applicant_unit 全称），
 * 不用四字别名；只有历史数据缺少全称时才退回别名。地图气泡仍用 unitAlias 保持紧凑。
 */
export function unitFullName(app: { unitShort?: string; applicantUnit?: string } | null | undefined): string {
  return (app?.applicantUnit || '').trim() || unitAlias(app)
}

/**
 * 状态提示文案。
 *
 * `approver` 只影响「已驳回」那句：申请人看到的是他要点的「一键新建」，
 * 审批人没有这个按钮，只能看到「申请人可一键新建后重新提交」，不指错操作。
 */
export function statusSentence(status: AppStatus, adjustNote?: string, approver = false): string {
  // 文案句式对齐设计稿：先片区经理、后场保部，逐级提示卡在哪一步
  if (status === 'PENDING') return '待审批，等待片区经理审批'
  if (status === 'SITE_PENDING') return '预审批，片区经理已通过，等待场保部审批'
  if (status === 'APPROVED')
    return adjustNote ? '已审批。场保部已调整本单，请按调整说明落实现场' : '已审批，请按安全措施落实现场'
  if (status === 'REJECTED') {
    return approver ? '已驳回，申请人可一键新建同内容单据后重新提交' : '已驳回，可一键新建同内容单据'
  }
  return '草稿未提交'
}

/**
 * 状态标签（列表角标、详情页、筛选 Tab 共用一套口径）：
 *   PENDING 待审批 → SITE_PENDING 预审批（片区经理已通过）→ APPROVED 已审批（场保部终审通过）。
 */
export function statusLabel(status: AppStatus): string {
  if (status === 'PENDING') return '待审批'
  if (status === 'SITE_PENDING') return '预审批'
  if (status === 'APPROVED') return '已审批'
  if (status === 'REJECTED') return '已驳回'
  return '草稿'
}
