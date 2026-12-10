import type { Application, HistoryChange } from '@/types'

/**
 * 审批记录时间线（对齐设计稿 components/ApplyCard.tsx 的 ApprovalRecord）。
 *
 * 设计稿把「提交申请」「修改单据」这类操作日志和审批节点画在同一条竖线上，
 * 这里沿用同一口径：
 * - 操作日志：动作 + 操作人 + 时间（有字段变更时逐条列出 从 → 到）；
 * - 审批节点：「场保部」+【结论】意见 + 审批人 时间；
 * 两类记录按时间升序穿插，待审批的节点补在最后。
 */

export interface ApprovalLogRow {
  kind: 'log'
  key: string
  time: string
  action: string
  operator: string
  changes: HistoryChange[]
}

export interface ApprovalNodeRow {
  kind: 'node'
  key: string
  time: string
  dept: string
  approver: string
  verdict: string
  opinion: string
  changes: HistoryChange[]
  /** 未审批时的占位文案（如「待审批」） */
  pending: string
}

export type ApprovalRow = ApprovalLogRow | ApprovalNodeRow

/** 结论文案与设计稿一致：驳回＝不同意、取消＝取消，其余都按「同意」 */
export function approvalVerdict(action: string): string {
  if (action === 'REJECT') return '不同意'
  if (action === 'CANCEL') return '取消'
  return '同意'
}

/**
 * 审批类动作：内容已经由审批节点承载，不再作为普通日志重复展示。
 * 清单照搬设计稿，避免「提交申请」这类真正的操作记录被误过滤。
 */
const APPROVAL_ACTIONS = new Set([
  '审批通过',
  '驳回',
  '片区经理通过',
  '场保部通过',
  '片区经理驳回',
  '场保部驳回',
  '片区经理修改后通过',
  '场保部修改后通过',
  '协调会通过原单',
  '协调会驳回',
  '协调会确认通过',
  '取消占道',
  '管理员补录',
])

/** 与审批同一时刻的字段变更，挂在审批节点下展示（设计稿 changesAt） */
function changesAt(app: Application, time: string): HistoryChange[] {
  return app.history.find((item) => item.time === time && item.changes?.length)?.changes ?? []
}

export function approvalTimeline(app: Application): ApprovalRow[] {
  const rows: ApprovalRow[] = []
  const seen = new Set<string>()

  for (const entry of app.history ?? []) {
    if (APPROVAL_ACTIONS.has(entry.action)) continue
    const key = `log|${entry.time}|${entry.action}|${entry.operator}`
    if (seen.has(key)) continue
    seen.add(key)
    rows.push({
      kind: 'log',
      key,
      time: entry.time,
      action: entry.action,
      operator: entry.operator,
      changes: entry.changes ?? [],
    })
  }

  // 旧单据（两级上线前只有一次场保部审批）已通过时，片区经理节点用该结论补齐
  const legacyArea =
    !app.areaApproval && (app.status === 'APPROVED' || app.status === 'EXPIRED') ? app.approval : undefined
  const areaRecord = app.areaApproval ?? legacyArea
  if (areaRecord) {
    rows.push({
      kind: 'node',
      key: `approval-片区经理-${areaRecord.time}`,
      time: areaRecord.time,
      dept: '片区经理',
      approver: areaRecord.approver,
      verdict: approvalVerdict(areaRecord.action),
      opinion: areaRecord.opinion,
      changes: changesAt(app, areaRecord.time),
      pending: '',
    })
  }
  if (app.approval) {
    rows.push({
      kind: 'node',
      key: `approval-场保部-${app.approval.time}`,
      time: app.approval.time,
      dept: '场保部',
      approver: app.approval.approver,
      verdict: approvalVerdict(app.approval.action),
      opinion: app.approval.opinion,
      changes: changesAt(app, app.approval.time),
      pending: '',
    })
  }

  // 流程还没走完：缺哪一级就补哪一级的等待节点，让「卡在哪一步」一眼可见
  const waiting = app.status === 'PENDING' || app.status === 'SITE_PENDING'
  if (waiting && !areaRecord) {
    rows.push({
      kind: 'node',
      key: 'approval-pending-area',
      time: '',
      dept: '片区经理',
      approver: '',
      verdict: '',
      opinion: '',
      changes: [],
      pending: '待审批',
    })
  }
  if (waiting && !app.approval) {
    const areaPassed = areaRecord && areaRecord.action !== 'REJECT'
    rows.push({
      kind: 'node',
      key: 'approval-pending-site',
      time: '',
      dept: '场保部',
      approver: '',
      verdict: '',
      opinion: '',
      changes: [],
      pending: areaPassed ? '待审批' : '待片区经理审批',
    })
  }

  // 时间升序；同一时刻日志在前、审批节点在后；没有时间的等待节点排最后
  return rows.sort((a, b) => {
    if (!a.time && !b.time) return 0
    if (!a.time) return 1
    if (!b.time) return -1
    const byTime = a.time.localeCompare(b.time)
    if (byTime !== 0) return byTime
    if (a.kind === b.kind) return 0
    return a.kind === 'log' ? -1 : 1
  })
}
