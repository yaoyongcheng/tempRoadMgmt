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
  const feature = features.find((item) => item.id === seg.featureId)
  const name = seg.roadName || feature?.name || `未知道路 ${seg.featureId}`
  const len = Math.max(0, seg.endM - seg.startM)
  return `${name} ${chainage(seg.startM)}～${chainage(seg.endM)} 约 ${len}m`
}

export function occupyText(type: OccupyType | ''): string {
  if (type === 'FULL') return '全占'
  if (type === 'HALF') return '半占'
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

export function statusSentence(status: AppStatus, adjustNote?: string): string {
  if (status === 'PENDING') return '已提交，等待场保部审批'
  if (status === 'APPROVED')
    return adjustNote ? '已通过。场保部已调整本单，请按调整说明落实现场' : '已通过，请按安全措施落实现场'
  if (status === 'REJECTED') return '已驳回，可修改后重新提交'
  if (status === 'EXPIRED') return '占道已结束，本单已完成'
  return '草稿未提交'
}

export function statusLabel(status: AppStatus): string {
  if (status === 'PENDING') return '待审批'
  if (status === 'APPROVED') return '已通过'
  if (status === 'REJECTED') return '已驳回'
  if (status === 'EXPIRED') return '已完成'
  return '草稿'
}
