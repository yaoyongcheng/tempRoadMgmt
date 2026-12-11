import type { Application, MapFeature, MapLabel, OccupyType } from '@/types'
import { SAFETY_OPTIONS } from '@/types'
import { occupyWidthText } from './format'
import { pointAlong } from './geometry'
import { layoutBubbles, type BubbleRect, type BubbleSpec } from './bubbleLayout'
import { bubbleParts } from './bubbleText'
import { bubbleHeadline, roadColorsFor, stopTimeText, stopTitle, viewSegments } from './occupyView'
import { buildAppPoints } from './points'
import { roadBandWidth } from './roadBand'
import { applyPeriodText, occupySpanText } from './time'

/**
 * 导出「临时占道申请表」PDF（迁移自设计稿 lib/exportApplyPdf.ts）。
 *
 * 做法与设计稿一致：先在 canvas 上按 A4 版式把表单画出来（地图作为一张图片贴进去），
 * 再把整页转成 JPEG 塞进一个最小 PDF 容器，最后走系统分享（移动端）或下载。
 * 这样不引入任何 PDF 依赖，离线也能导出。
 */

const FONT = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif'
const PAGE_W = 794
const PAGE_MIN_H = 1123
const MARGIN = 28
const LABEL_W = 96
const NOTES = [
  '1. 申请单位应将该表置于现场占道处；',
  '2. 申请单位负责管理现场，设立占道标志、绕行标志、安全围栏、安全警告和夜间红灯标志等；',
  '3. 占道作业如扩大作业范围、延长作业时间或转移作业部位，需重新办理临时占道申请表；',
  '4. 占道作业结束后申请单位负责清理现场。',
]

/** 导出需要的地图数据（来自地图 store，坐标已统一到 viewBox 视口） */
export interface PdfMapSource {
  baseContent: string
  viewBox: string
  features: MapFeature[]
  labels: MapLabel[]
  roadLabels: { name: string; x: number; y: number; angle: number }[]
}

export interface PdfExportOptions {
  /**
   * 表单与地图气泡里是否出现「申请单位」。
   *
   * 劳务分包（LABOR）只能看自己提交的单，单位就是自己，表格首行与气泡都不再重复；
   * 管理端（片区经理 / 场保部）要看是谁报的，保持展示。默认 true，行为与改动前一致。
   */
  showUnit?: boolean
}

export interface PdfExportResult {
  result: 'shared' | 'saved' | 'cancelled'
  /** 生成的文件名，便于提示用户去哪里找 */
  filename: string
}

export async function exportApplyPdf(
  app: Application,
  source: PdfMapSource,
  options: PdfExportOptions = {},
): Promise<PdfExportResult> {
  const showUnit = options.showUnit !== false
  // 先算出表单各行的排版结果：地图单元格的高度决定贴图的宽高比，
  // 贴图按这个比例裁viewBox，才能正好铺满单元格而不留大片空白
  const metrics = measureForm(app, source.features)
  const art = buildMapSvg(app, source, metrics.mapAspect, showUnit)
  const image = await loadSvg(art.svg).catch(() => null)
  const canvas = paintForm(app, image, art, metrics, showUnit)
  const jpeg = dataUrlBytes(canvas.toDataURL('image/jpeg', 0.86))
  const blob = jpegToPdf(jpeg, canvas.width, canvas.height)
  const filename = `${app.code}-临时占道申请表.pdf`
  const result = await deliverPdf(blob, filename, `${app.code} 临时占道申请表`)
  return { result, filename }
}

/** 地图贴图四周留白（纸张像素）：比表格线略内收，看起来不会贴边 */
const MAP_PAD = 8

/** 表单里靠内容决定的排版结果：先量一次，画的时候直接用，避免画一半再回改尺寸 */
interface FormMetrics {
  reasonLines: string[]
  occupyRows: OccupyPiece[][]
  safetyRows: string[][]
  areaApproval: ApprovalBlock
  siteApproval: ApprovalBlock
  noteWrapped: string[]
  reasonH: number
  occupyH: number
  safetyH: number
  notesH: number
  mapH: number
  /** 地图单元格（去掉留白）的宽高比：贴图 viewBox 按它裁剪 */
  mapAspect: number
}

function measureForm(app: Application, features: MapFeature[]): FormMetrics {
  const probe = document.createElement('canvas').getContext('2d')
  if (!probe) throw new Error('canvas')
  const innerW = PAGE_W - MARGIN * 2
  const valueW = innerW - LABEL_W
  const reasonLines = wrap(probe, app.reason?.trim() || '未填', valueW - 16, `500 13px ${FONT}`)
  const occupyRows = occupyRowsOf(app, features)
  const safetyRows = checkRows(probe, [...SAFETY_OPTIONS], valueW - 16)
  // 审批意见按设计稿分「片区经理」「场保部」两栏
  const areaApproval = approvalBlock(probe, app, '片区经理', valueW - 16)
  const siteApproval = approvalBlock(probe, app, '场保部', valueW - 16)
  const noteWrapped = NOTES.flatMap((line) => wrap(probe, line, valueW - 16, `400 11px ${FONT}`))

  const reasonH = Math.max(34, reasonLines.length * 18 + 14)
  const occupyH = Math.max(34, occupyRows.length * 22 + 14)
  const safetyH = Math.max(40, safetyRows.length * 22 + 14)
  const notesH = Math.max(72, noteWrapped.length * 15 + 14)
  const fixed =
    48 + 34 + 34 + reasonH + 34 + 34 + occupyH + safetyH + areaApproval.height + siteApproval.height + notesH
  const mapH = Math.max(380, PAGE_MIN_H - MARGIN * 2 - fixed)
  return {
    reasonLines,
    occupyRows,
    safetyRows,
    areaApproval,
    siteApproval,
    noteWrapped,
    reasonH,
    occupyH,
    safetyH,
    notesH,
    mapH,
    mapAspect: (innerW - MAP_PAD * 2) / Math.max(1, mapH - MAP_PAD * 2),
  }
}

/* ------------------------------ 表单绘制 ------------------------------ */

function paintForm(
  app: Application,
  mapImage: HTMLImageElement | null,
  art: MapArt,
  m: FormMetrics,
  showUnit: boolean,
): HTMLCanvasElement {
  const innerW = PAGE_W - MARGIN * 2
  const halfW = (innerW - LABEL_W * 2) / 2
  const { reasonLines, occupyRows, safetyRows, areaApproval, siteApproval, noteWrapped } = m
  const { reasonH, occupyH, safetyH, notesH, mapH } = m
  const pageH =
    MARGIN * 2 +
    mapH +
    reasonH +
    occupyH +
    safetyH +
    notesH +
    areaApproval.height +
    siteApproval.height +
    48 +
    34 +
    34 +
    34 +
    34

  const scale = 2
  const canvas = document.createElement('canvas')
  canvas.width = PAGE_W * scale
  canvas.height = pageH * scale
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas')
  ctx.scale(scale, scale)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, PAGE_W, pageH)

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#1c2430'
  ctx.font = `700 22px ${FONT}`
  ctx.fillText('临时占道申请表', PAGE_W / 2, MARGIN + 16)
  ctx.font = `400 11px ${FONT}`
  ctx.fillStyle = '#5c6b80'
  ctx.fillText(`编号 ${app.code}`, PAGE_W / 2, MARGIN + 36)
  ctx.textAlign = 'left'
  drawStatusBadge(ctx, pdfStatusBadge(app.status))

  let y = MARGIN + 48
  const x = MARGIN
  // 劳务端不出现「申请单位」，首行改放联系人 + 联系电话；「占道类型」整行铺开
  y = showUnit
    ? pairRow(ctx, x, y, halfW, [
        ['申请单位', app.applicantUnit || '未填'],
        ['联系人', app.contact || '未填'],
      ])
    : pairRow(ctx, x, y, halfW, [
        ['联系人', app.contact || '未填'],
        ['联系电话', app.phone || '未填'],
      ])
  y = occupyTypeRow(ctx, x, y, innerW, halfW, occupyKinds(app), app.phone || '未填', showUnit)
  y = textRow(ctx, x, y, innerW, '申请原因', reasonLines, reasonH)
  y = textRow(ctx, x, y, innerW, '申请时段', [applyPeriodText({ date: app.date, endDate: app.applyEndDate, startTime: app.startTime })], 34)
  y = textRow(
    ctx,
    x,
    y,
    innerW,
    '占道时间',
    [
      occupySpanText({
        date: app.date,
        endDate: app.applyEndDate,
        startTime: app.startTime,
        endTime: app.endTime,
      }),
    ],
    34,
  )
  y = mapRow(ctx, x, y, innerW, mapH, mapImage, art, pageH)
  y = occupyInfoRow(ctx, x, y, innerW, occupyRows, occupyH)
  y = safetyRow(ctx, x, y, innerW, safetyRows, safetyH, app.safety)
  y = approvalRow(ctx, x, y, innerW, areaApproval)
  y = approvalRow(ctx, x, y, innerW, siteApproval)
  textRow(ctx, x, y, innerW, '备注', noteWrapped, notesH, `400 11px ${FONT}`)
  return canvas
}

function pairRow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  halfW: number,
  cells: [string, string][],
): number {
  const h = 34
  let cursor = x
  for (const [label, value] of cells) {
    labelCell(ctx, cursor, y, LABEL_W, h, label)
    valueCell(ctx, cursor + LABEL_W, y, halfW, h, value)
    cursor += LABEL_W + halfW
  }
  return y + h
}

function occupyTypeRow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  innerW: number,
  halfW: number,
  kinds: Set<OccupyType>,
  phone: string,
  /** false = 首行已经放过联系电话，这里让「占道类型」占满整行，不再重复电话 */
  withPhone = true,
): number {
  const h = 34
  const kindsW = withPhone ? halfW : innerW - LABEL_W
  labelCell(ctx, x, y, LABEL_W, h, '占道类型')
  strokeCell(ctx, x + LABEL_W, y, kindsW, h)
  drawChecks(ctx, x + LABEL_W + 8, y + h / 2, [
    { label: '全幅', on: kinds.has('FULL') },
    { label: '半幅', on: kinds.has('HALF') },
  ])
  if (!withPhone) return y + h
  labelCell(ctx, x + LABEL_W + halfW, y, LABEL_W, h, '联系电话')
  valueCell(ctx, x + LABEL_W * 2 + halfW, y, innerW - LABEL_W * 2 - halfW, h, phone)
  return y + h
}

function textRow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  innerW: number,
  label: string,
  lines: string[],
  h: number,
  font = `500 13px ${FONT}`,
): number {
  labelCell(ctx, x, y, LABEL_W, h, label)
  strokeCell(ctx, x + LABEL_W, y, innerW - LABEL_W, h)
  ctx.save()
  ctx.beginPath()
  ctx.rect(x + LABEL_W, y, innerW - LABEL_W, h)
  ctx.clip()
  ctx.font = font
  ctx.fillStyle = '#1c2430'
  ctx.textBaseline = 'top'
  lines.forEach((line, index) =>
    ctx.fillText(line, x + LABEL_W + 8, y + 8 + index * (font.includes('11px') ? 15 : 18)),
  )
  ctx.restore()
  return y + h
}

function mapRow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  image: HTMLImageElement | null,
  art: MapArt,
  pageH: number,
): number {
  strokeCell(ctx, x, y, w, h)
  ctx.save()
  ctx.beginPath()
  ctx.rect(x + 1, y + 1, w - 2, h - 2)
  ctx.clip()
  ctx.fillStyle = '#f4f7fb'
  ctx.fillRect(x, y, w, h)
  let rect: { x: number; y: number; w: number; h: number } | null = null
  if (image && image.width > 0 && image.height > 0) {
    // 贴图的取景框已按单元格宽高比裁好，这里等比铺满即可（两侧不会再有空白）
    const scale = Math.min((w - MAP_PAD * 2) / image.width, (h - MAP_PAD * 2) / image.height)
    const dw = image.width * scale
    const dh = image.height * scale
    rect = { x: x + (w - dw) / 2, y: y + (h - dh) / 2, w: dw, h: dh }
    ctx.drawImage(image, rect.x, rect.y, dw, dh)
  } else {
    ctx.fillStyle = '#5c6b80'
    ctx.font = `500 14px ${FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('平面图未能生成', x + w / 2, y + h / 2)
    ctx.textAlign = 'left'
  }
  ctx.restore()
  // 气泡画在地图单元格之外（不跟随 clip），只受纸张边界约束
  if (rect) paintCallouts(ctx, art, rect, { x, y, w, h }, pageH)
  return y + h
}

type OccupyPiece = { kind: 'text'; text: string } | { kind: 'chip'; chip: OccupyType }

function occupyInfoRow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  innerW: number,
  rows: OccupyPiece[][],
  h: number,
): number {
  labelCell(ctx, x, y, LABEL_W, h, '占道信息')
  strokeCell(ctx, x + LABEL_W, y, innerW - LABEL_W, h)
  ctx.save()
  ctx.beginPath()
  ctx.rect(x + LABEL_W, y, innerW - LABEL_W, h)
  ctx.clip()
  rows.forEach((row, index) => drawOccupyLine(ctx, x + LABEL_W + 8, y + 8 + index * 22, row))
  ctx.restore()
  return y + h
}

function drawOccupyLine(ctx: CanvasRenderingContext2D, x: number, y: number, parts: OccupyPiece[]): void {
  let cursor = x
  const mid = y + 9
  ctx.font = `500 13px ${FONT}`
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  for (const part of parts) {
    if (part.kind === 'text') {
      ctx.fillStyle = '#1c2430'
      ctx.fillText(part.text, cursor, mid)
      cursor += ctx.measureText(part.text).width
      continue
    }
    const label = occupyWidthText(part.chip)
    const w = ctx.measureText(label).width + 10
    const top = mid - 8
    ctx.fillStyle = part.chip === 'FULL' ? '#f8d5d5' : '#ffe8a8'
    roundRect(ctx, cursor, top, w, 16, 3)
    ctx.fill()
    ctx.fillStyle = part.chip === 'FULL' ? '#b42318' : '#6b4a00'
    ctx.textAlign = 'center'
    ctx.fillText(label, cursor + w / 2, mid)
    ctx.textAlign = 'left'
    cursor += w
  }
}

function safetyRow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  innerW: number,
  rows: string[][],
  h: number,
  selected: string[],
): number {
  labelCell(ctx, x, y, LABEL_W, h, '安全措施')
  strokeCell(ctx, x + LABEL_W, y, innerW - LABEL_W, h)
  ctx.font = `500 13px ${FONT}`
  rows.forEach((row, index) => {
    let cursor = x + LABEL_W + 8
    const mid = y + 8 + 11 + index * 22
    for (const label of row) {
      checkbox(ctx, cursor, mid - 6, selected.includes(label))
      cursor += 16
      ctx.fillStyle = '#1c2430'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, cursor, mid)
      cursor += ctx.measureText(label).width + 14
    }
  })
  return y + h
}

interface ApprovalBlock {
  label: string
  lines: string[]
  meta: string
  height: number
  pending: boolean
}

function approvalRow(ctx: CanvasRenderingContext2D, x: number, y: number, innerW: number, block: ApprovalBlock): number {
  labelCell(ctx, x, y, LABEL_W, block.height, block.label)
  strokeCell(ctx, x + LABEL_W, y, innerW - LABEL_W, block.height)
  const left = x + LABEL_W + 8
  ctx.save()
  ctx.beginPath()
  ctx.rect(x + LABEL_W, y, innerW - LABEL_W, block.height)
  ctx.clip()
  ctx.font = `500 13px ${FONT}`
  ctx.fillStyle = block.pending ? '#5c6b80' : '#1c2430'
  ctx.textBaseline = 'top'
  block.lines.forEach((line, index) => ctx.fillText(line, left, y + 8 + index * 18))
  if (block.meta) {
    ctx.fillStyle = '#5c6b80'
    ctx.font = `400 12px ${FONT}`
    ctx.fillText(block.meta, left, y + 8 + block.lines.length * 18 + 4)
  }
  ctx.restore()
  return y + block.height
}

function drawStatusBadge(ctx: CanvasRenderingContext2D, text: string): void {
  const padX = 10
  ctx.font = `700 12px ${FONT}`
  const bw = ctx.measureText(text).width + padX * 2
  const bh = 24
  const bx = PAGE_W - MARGIN - bw
  const by = MARGIN + 6
  ctx.fillStyle = text === '已驳回' ? '#fde8e8' : text === '已审批' ? '#e8f7ef' : '#e8f1ff'
  ctx.strokeStyle = text === '已驳回' ? '#e23b3b' : text === '已审批' ? '#1f9d62' : '#3b7cff'
  ctx.lineWidth = 1
  roundRect(ctx, bx, by, bw, bh, 4)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = text === '已驳回' ? '#b42318' : text === '已审批' ? '#0f7a45' : '#2457d6'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, bx + bw / 2, by + bh / 2)
  ctx.textAlign = 'left'
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function pdfStatusBadge(status: Application['status']): string {
  if (status === 'APPROVED') return '已审批'
  if (status === 'REJECTED') return '已驳回'
  if (status === 'SITE_PENDING') return '预审批'
  if (status === 'PENDING') return '待审批'
  return '草稿'
}

/**
 * 审批意见：设计稿是「片区经理 → 场保部」两栏，两级各取自己的记录。
 *
 * 旧单据（两级上线前只有一次场保部审批）已通过时，片区经理栏复用该结论补齐，
 * 避免打印出来出现「已审批 + 片区经理空着」的矛盾。
 */
function approvalBlock(
  ctx: CanvasRenderingContext2D,
  app: Application,
  dept: '片区经理' | '场保部',
  width: number,
): ApprovalBlock {
  const legacyArea =
    dept === '片区经理' && !app.areaApproval && app.status === 'APPROVED'
      ? app.approval
      : undefined
  const record = dept === '片区经理' ? (app.areaApproval ?? legacyArea) : app.approval
  if (record) {
    const verdict =
      record.action === 'REJECT' ? '【不同意】' : record.action === 'CANCEL' ? '【取消】' : '【同意】'
    const opinion = record.opinion.trim() || '同意'
    const lines = wrap(ctx, `${verdict}${opinion}`, width, `500 13px ${FONT}`)
    const meta = `${record.approver} ${formatApprovalTime(record.time)}`
    return { label: dept, lines, meta, height: Math.max(52, 8 + lines.length * 18 + 22), pending: false }
  }
  let waiting = '—'
  if (app.status === 'PENDING') {
    waiting = dept === '片区经理' ? '待审批' : '待片区经理审批'
  } else if (app.status === 'SITE_PENDING') {
    waiting = '待审批'
  } else if (app.status === 'DRAFT') {
    waiting = '草稿'
  }
  return { label: dept, lines: [waiting], meta: '', height: 34, pending: true }
}

/** 审批时间：按设计稿口径写成「12月9日 周三 14:10」 */
function formatApprovalTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()]
  const h = String(date.getHours()).padStart(2, '0')
  const min = String(date.getMinutes()).padStart(2, '0')
  return `${date.getMonth() + 1}月${date.getDate()}日 ${week} ${h}:${min}`
}

function labelCell(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, text: string): void {
  ctx.fillStyle = '#f3f5f8'
  ctx.fillRect(x, y, w, h)
  strokeCell(ctx, x, y, w, h)
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  ctx.fillStyle = '#1c2430'
  ctx.font = `700 13px ${FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x + w / 2, y + h / 2)
  ctx.restore()
}

function valueCell(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, text: string): void {
  strokeCell(ctx, x, y, w, h)
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  ctx.fillStyle = '#1c2430'
  ctx.font = `500 13px ${FONT}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x + 8, y + h / 2)
  ctx.restore()
}

function strokeCell(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.strokeStyle = '#243044'
  ctx.lineWidth = 1
  ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1))
}

function checkbox(ctx: CanvasRenderingContext2D, x: number, y: number, on: boolean): void {
  ctx.save()
  ctx.strokeStyle = '#1c2430'
  ctx.lineWidth = 1.2
  ctx.strokeRect(x + 0.5, y + 0.5, 12, 12)
  if (on) {
    ctx.beginPath()
    ctx.lineWidth = 1.8
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.moveTo(x + 2.4, y + 6.4)
    ctx.lineTo(x + 5.1, y + 9.6)
    ctx.lineTo(x + 10.2, y + 3)
    ctx.stroke()
  }
  ctx.restore()
}

function drawChecks(
  ctx: CanvasRenderingContext2D,
  x: number,
  midY: number,
  items: { label: string; on: boolean }[],
): void {
  ctx.font = `500 13px ${FONT}`
  ctx.fillStyle = '#1c2430'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  let cursor = x
  for (const item of items) {
    checkbox(ctx, cursor, midY - 6, item.on)
    cursor += 16
    ctx.fillText(item.label, cursor, midY)
    cursor += ctx.measureText(item.label).width + 14
  }
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, font: string): string[] {
  ctx.font = font
  const source = text || ''
  if (!source) return ['']
  const lines: string[] = []
  let line = ''
  for (const ch of source) {
    const next = line + ch
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line)
      line = ch
    } else line = next
  }
  if (line) lines.push(line)
  return lines.length ? lines : ['']
}

/**
 * 占道类型勾选项：由**地图上所有车辆**的幅别决定。
 *
 * 全幅 / 半幅 / 两者都勾的唯一依据是车（地图上的点位）：
 *   - 全部车辆都是半幅 → 只勾半幅；
 *   - 全部车辆都是全幅 → 只勾全幅；
 *   - 既有全幅又有半幅 → 两个都勾。
 * 不能只看路段级 `seg.occupyType`：它是「有全幅就算全幅」的汇总值，
 * 一条路上混着全幅与半幅车辆时会被压成单一值，勾选就少了一项。
 *
 * 取值优先级与地图一致：详情页的点位由申请级 `vehicles` 生成（见 utils/points），
 * 所以先按车辆取；还没有车辆明细时退回路段下的点位 `stops`（选段页表单态），
 * 最后才退回路段汇总与单据默认值，保证任何单据都不会整行空白。
 */
function occupyKinds(app: Application): Set<OccupyType> {
  const kinds = new Set<OccupyType>()
  for (const line of app.vehicles ?? []) {
    if (line.occupyType) kinds.add(line.occupyType)
  }
  if (!kinds.size) {
    for (const seg of app.segments) {
      for (const stop of seg.stops ?? []) {
        if (stop.occupyType) kinds.add(stop.occupyType)
      }
    }
  }
  if (!kinds.size) {
    for (const seg of app.segments) {
      if (seg.occupyType) kinds.add(seg.occupyType)
    }
  }
  if (!kinds.size && app.defaultOccupy) kinds.add(app.defaultOccupy)
  return kinds
}

function occupyRowsOf(app: Application, features: MapFeature[]): OccupyPiece[][] {
  const groups = viewSegments(app, features)
  if (!groups.length) return [[{ kind: 'text', text: '未选择占道位置' }]]
  const rows: OccupyPiece[][] = []
  for (const seg of groups) {
    if (!seg.stops.length) {
      rows.push([{ kind: 'text', text: `${seg.name}：未安排车辆` }])
      continue
    }
    for (const stop of seg.stops) {
      rows.push([
        { kind: 'text', text: `${seg.name}：${stop.type} ` },
        { kind: 'chip', chip: stop.occupyType },
        { kind: 'text', text: ` ${Math.max(1, stop.count)}辆 ${stopTimeText(app, stop)}` },
      ])
    }
  }
  return rows
}

function checkRows(ctx: CanvasRenderingContext2D, labels: string[], width: number): string[][] {
  ctx.font = `500 13px ${FONT}`
  const rows: string[][] = [[]]
  let used = 0
  for (const label of labels) {
    const itemW = 16 + ctx.measureText(label).width + 14
    const row = rows[rows.length - 1]
    if (row.length && used + itemW > width) {
      rows.push([label])
      used = itemW
    } else {
      row.push(label)
      used += itemW
    }
  }
  return rows.filter((row) => row.length)
}

/* ------------------------------ 地图转图片 ------------------------------ */

/** PDF 里的一个点位：坐标是底图 viewBox 单位，绘制时再换算到纸张像素 */
interface PdfDot {
  id: string
  x: number
  y: number
  color: string
  title: string
  detail: string
}

/** 地图这一块的全部产物：贴图 SVG + 点位 + 图幅范围 + 底图注记占位 */
interface MapArt {
  svg: string
  bounds: { minX: number; minY: number; maxX: number; maxY: number }
  dots: PdfDot[]
  obstacles: BubbleRect[]
}

function buildMapSvg(app: Application, source: PdfMapSource, aspect: number, showUnit: boolean): MapArt {
  const inner = source.baseContent.replace(/^[\s\S]*?<svg[^>]*>/i, '').replace(/<\/svg>\s*$/i, '')
  const roads = source.features.filter(
    (feature): feature is MapFeature & { geometry: { kind: 'polyline'; points: [number, number][]; lengthM: number } } =>
      feature.type === 'ROAD' && feature.geometry.kind === 'polyline',
  )
  const colors = roadColorsFor(app.segments)
  const selected = new Set(app.segments.map((seg) => seg.featureId))
  // 高亮线宽 = 底图绿带的完整宽度（主路 4 / 支路 2.4 个图幅单位）。
  // 之前这里写死 9，比绿道宽一倍多，导出后整条路连同两侧底图注记一起被糊掉。
  const hot = roads
    .filter((road) => selected.has(road.id))
    .map(
      (road) =>
        `<polyline points="${road.geometry.points.map((point) => point.join(',')).join(' ')}" fill="none"` +
        ` stroke="${colors[road.id] || '#2457D6'}" stroke-width="${roadBandWidth(road.props?.width)}" stroke-linecap="round"/>`,
    )
    .join('')

  const points = buildAppPoints(app, source.features)
  const dots: PdfDot[] = []
  const dotSvg: string[] = []
  for (const point of points) {
    const road = roads.find((item) => item.id === point.featureId)
    if (!road || road.geometry.lengthM <= 0) continue
    const atM = point.atM ?? 0
    const ratio = Math.min(1, Math.max(0, atM / road.geometry.lengthM))
    const [cx, cy] = pointAlong(road.geometry.points, ratio)
    dots.push({
      id: point.id,
      x: cx,
      y: cy,
      color: point.color,
      // 标题首段固定是「申请单位」，与页面上的气泡（详情 / 总图 / 实时地图）同一口径；
      // 劳务端的导出不带单位（只看自己提交的单），只留「车型 · N 辆 · 幅别」
      title: showUnit
        ? bubbleHeadline(
            app.applicantUnit,
            point.vehicle
              ? stopTitle({ type: point.vehicle.type, count: point.vehicle.count, occupyType: point.vehicle.occupyType })
              : '路段占道',
          )
        : point.vehicle
          ? stopTitle({ type: point.vehicle.type, count: point.vehicle.count, occupyType: point.vehicle.occupyType })
          : '路段占道',
      detail: point.range,
    })
    dotSvg.push(
      `<circle cx="${cx}" cy="${cy}" r="8" fill="#fff"/>` +
        `<circle cx="${cx}" cy="${cy}" r="6" fill="${point.color}" stroke="#fff" stroke-width="1.5"/>`,
    )
  }

  const full = parseBounds(source.viewBox)
  // 取景框按「本次占道范围」裁：底图整幅等比缩进表格里两侧会剩一大片空白
  const crop = cropViewBox(
    full,
    roads.filter((road) => selected.has(road.id)),
    dots,
    aspect,
  )
  const width = 1200
  const height = Math.round(width / Math.max(0.01, aspect))
  const viewBox = `${crop.minX.toFixed(2)} ${crop.minY.toFixed(2)} ${(crop.maxX - crop.minX).toFixed(2)} ${(crop.maxY - crop.minY).toFixed(2)}`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewBox}">` + `${inner}${hot}${dotSvg.join('')}</svg>`
  return { svg, bounds: crop, dots, obstacles: obstaclesOf(source, roads) }
}

/**
 * 贴图取景框：按单元格的宽高比「铺满」整幅底图，再往本次占道的位置偏一点。
 *
 * 为什么不再按占道范围无限收紧：占道范围往往只占底图一小块，按它裁会把平面图放到
 * 一条路占满整格、旁边几条绿色道路全被切掉，反而看不清位置关系。这里只做两件事——
 * 1. 取景框固定为底图「刚好铺满单元格」的那块（宽高比与单元格严格一致）；
 * 2. 在不越出底图的前提下，把这块往本次占道的路段与点位上靠，让占道位置居中一些。
 * 这样既铺满了表格框，又不会比「整幅底图等比放大铺满」更大，路段与点位不会被裁掉。
 */
function cropViewBox(
  full: { minX: number; minY: number; maxX: number; maxY: number },
  roads: { geometry: { points: [number, number][] } }[],
  dots: PdfDot[],
  aspect: number,
): { minX: number; minY: number; maxX: number; maxY: number } {
  const fullW = Math.max(1, full.maxX - full.minX)
  const fullH = Math.max(1, full.maxY - full.minY)
  // 刚好铺满单元格的窗口：宽高比一致，且尽量用满底图
  const w = Math.min(fullW, fullH * aspect)
  const h = w / aspect

  const xs: number[] = []
  const ys: number[] = []
  for (const road of roads) {
    for (const [x, y] of road.geometry.points) {
      xs.push(x)
      ys.push(y)
    }
  }
  for (const dot of dots) {
    xs.push(dot.x)
    ys.push(dot.y)
  }
  if (!xs.length) {
    return {
      minX: full.minX + (fullW - w) / 2,
      minY: full.minY + (fullH - h) / 2,
      maxX: full.minX + (fullW + w) / 2,
      maxY: full.minY + (fullH + h) / 2,
    }
  }

  // 占道范围的中心：窗口往它靠，但不越出底图
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2
  const x = Math.min(Math.max(cx - w / 2, full.minX), Math.max(full.minX, full.maxX - w))
  const y = Math.min(Math.max(cy - h / 2, full.minY), Math.max(full.minY, full.maxY - h))
  return { minX: x, minY: y, maxX: x + w, maxY: y + h }
}

/**
 * 地图气泡：画在**纸张坐标系**里，因此可以越出地图图幅（单元格内留白、页边距），
 * 但先按纸张裁切，任何气泡都不会被纸边切掉。
 *
 * 字号、内边距固定按纸张像素给（标题 12 / 明细 11 / 行高 16.5），**不随地图缩放放大**：
 * 取景框按占道范围收紧后地图放大了三成多，如果气泡跟着放大，就会把平面图整块盖住。
 * 圆点的避让半径仍按图幅单位换算（它是画在图上的几何量）。位置策略交给共享的 bubbleLayout。
 */
function paintCallouts(
  ctx: CanvasRenderingContext2D,
  art: MapArt,
  rect: { x: number; y: number; w: number; h: number },
  cell: { x: number; y: number; w: number; h: number },
  pageH: number,
): void {
  const vb = art.bounds
  const vbW = Math.max(1, vb.maxX - vb.minX)
  const k = rect.w / vbW
  if (!art.dots.length || k <= 0) return

  const dots = art.dots.map((dot) => ({
    id: dot.id,
    x: rect.x + (dot.x - vb.minX) * k,
    y: rect.y + (dot.y - vb.minY) * k,
    // 避让半径 9 个图幅单位：圆点外环 8 + 一圈呼吸量，比圆点本身大一点即可
    r: 9 * k,
  }))

  const titlePx = 12
  const bodyPx = 10.5
  const linePx = 16
  const topPx = 15
  const padX = 7
  const padY = 6
  const radius = 5

  const specs: BubbleSpec[] = art.dots.map((dot, index) => {
    // 都按 700 量：高亮段是粗体，按粗体量才不会让气泡比文字窄
    ctx.font = `700 ${titlePx}px ${FONT}`
    const titleW = ctx.measureText(dot.title).width
    ctx.font = `700 ${bodyPx}px ${FONT}`
    const detailW = dot.detail ? ctx.measureText(dot.detail).width : 0
    return {
      id: dot.id,
      x: dots[index].x,
      y: dots[index].y,
      w: Math.ceil(Math.max(titleW, detailW) + padX * 2 + 2),
      h: topPx + (dot.detail ? linePx : 0) + padY,
    }
  })
  if (!specs.length) return

  const obstacles = art.obstacles.map((item) => ({
    x: rect.x + (item.x - vb.minX) * k,
    y: rect.y + (item.y - vb.minY) * k,
    w: item.w * k,
    h: item.h * k,
  }))
  // 边界给的是「地图单元格」而不是「贴图本身」：贴图两侧有不等的白边，
  // 气泡可以越出图幅挂到白边上；单元格外面是表格文字，不再占用。
  // 纸张边界由下面的 clip 兜底，任何情况下都不会被纸边切掉。
  const placed = layoutBubbles(
    specs,
    dots,
    { minX: cell.x + 2, minY: cell.y + 2, maxX: cell.x + cell.w - 2, maxY: cell.y + cell.h - 2 },
    { inset: 2, gap: 10, leaderInset: 5, obstacles },
  )

  const byId = new Map(art.dots.map((dot) => [dot.id, dot]))
  ctx.save()
  // 纸张边界：气泡再怎么外扩也不会被切掉一角
  ctx.beginPath()
  ctx.rect(1, 1, PAGE_W - 2, pageH - 2)
  ctx.clip()
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  for (const box of placed) {
    const dot = byId.get(box.id)
    if (!dot) continue
    ctx.strokeStyle = dot.color
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.moveTo(box.leader.x1, box.leader.y1)
    ctx.lineTo(box.leader.x2, box.leader.y2)
    ctx.stroke()

    ctx.fillStyle = '#fff'
    ctx.strokeStyle = dot.color
    ctx.lineWidth = 1.2
    roundRect(ctx, box.x, box.y, box.w, box.h, radius)
    ctx.fill()
    ctx.stroke()

    // 与页面气泡同一套规则：正文默认深色，只有「时间」「全幅/半幅」用点位色加粗高亮
    paintRuns(ctx, dot.title, box.x + padX, box.y + topPx, titlePx, 600, '#1c2836', dot.color)
    if (dot.detail) {
      paintRuns(ctx, dot.detail, box.x + padX, box.y + topPx + linePx, bodyPx, 400, '#3d4d66', dot.color)
    }
  }
  ctx.restore()
}

/**
 * 按高亮片段逐段绘制一行文字。
 *
 * 高亮段与普通段的字号相同、字重与颜色不同，所以不能整行一次 fillText：
 * 逐段量宽、逐段推进游标，保证换了字重之后后面几段的位置依然对得上。
 */
function paintRuns(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  baseWeight: number,
  baseColor: string,
  hlColor: string,
): void {
  let cursor = x
  for (const part of bubbleParts(text)) {
    ctx.font = `${part.hl ? 700 : baseWeight} ${size}px ${FONT}`
    ctx.fillStyle = part.hl ? hlColor : baseColor
    ctx.fillText(part.text, cursor, y)
    cursor += ctx.measureText(part.text).width
  }
}

function parseBounds(viewBox: string): { minX: number; minY: number; maxX: number; maxY: number } {
  const parts = viewBox.split(/[\s,]+/).map(Number)
  const minX = Number.isFinite(parts[0]) ? parts[0] : 0
  const minY = Number.isFinite(parts[1]) ? parts[1] : 0
  const w = Number.isFinite(parts[2]) ? parts[2] : 400
  const h = Number.isFinite(parts[3]) ? parts[3] : 380
  return { minX, minY, maxX: minX + w, maxY: minY + h }
}

/**
 * 底图注记占位框：市政路名、建筑名、各路段中点处的路名。
 *
 * 只用于给气泡位置打分（压在注记上会扣分），拿到的是近似框——宁可估宽一点，
 * 让气泡往空白处让，也不要正好盖在路名上。
 */
function obstaclesOf(source: PdfMapSource, roads: MapFeature[]): BubbleRect[] {
  const out: BubbleRect[] = []
  for (const label of source.roadLabels) {
    const len = label.name.length * 10 + 8
    const vertical = Math.abs(label.angle) > 45 && Math.abs(label.angle) < 135
    out.push(
      vertical
        ? { x: label.x - 9, y: label.y - len / 2, w: 18, h: len }
        : { x: label.x - len / 2, y: label.y - 10, w: len, h: 18 },
    )
  }
  for (const label of source.labels) {
    const w = label.name.length * 8 + 6
    out.push({ x: label.x - w / 2, y: label.y - 8, w, h: 14 })
  }
  for (const road of roads) {
    if (road.geometry.kind !== 'polyline') continue
    const [x, y] = pointAlong(road.geometry.points, 0.5)
    const w = road.name.length * 9 + 6
    out.push({ x: x - w / 2, y: y - 7, w, h: 14 })
  }
  return out
}

function loadSvg(svg: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('svg'))
    }
    image.src = url
  })
}

/* ------------------------------ PDF 打包 ------------------------------ */

function dataUrlBytes(url: string): Uint8Array {
  const encoded = url.slice(url.indexOf(',') + 1)
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** 单页 PDF：一张 JPEG 铺满整页，xref/对象表按最小实现拼出来 */
export function jpegToPdf(jpeg: Uint8Array, pxW: number, pxH: number): Blob {
  const pageW = 595.28
  const pageH = Math.round(((pageW * pxH) / pxW) * 100) / 100
  const encoder = new TextEncoder()
  const parts: Uint8Array[] = []
  const push = (part: string | Uint8Array): number => parts.push(typeof part === 'string' ? encoder.encode(part) : part)
  const size = (): number => parts.reduce((sum, part) => sum + part.length, 0)
  push('%PDF-1.4\n')
  const offsets = [0]
  const obj = (body: string): void => {
    offsets.push(size())
    push(body)
  }
  obj('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')
  obj('2 0 obj\n<< /Type /Pages /Count 1 /Kids [3 0 R] >>\nendobj\n')
  obj(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Contents 4 0 R /Resources << /XObject << /Im0 5 0 R >> >> >>\nendobj\n`,
  )
  const content = `q\n${pageW} 0 0 ${pageH} 0 0 cm\n/Im0 Do\nQ\n`
  obj(`4 0 obj\n<< /Length ${encoder.encode(content).length} >>\nstream\n${content}endstream\nendobj\n`)
  offsets.push(size())
  push(
    `5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pxW} /Height ${pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
  )
  push(jpeg)
  push('\nendstream\nendobj\n')
  const xrefAt = size()
  let xref = `xref\n0 ${offsets.length}\n0000000000 65535 f \n`
  for (let i = 1; i < offsets.length; i += 1) xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  xref += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF`
  push(xref)
  const bytes = new Uint8Array(size())
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.length
  }
  return new Blob([bytes], { type: 'application/pdf' })
}

export async function deliverPdf(blob: Blob, filename: string, title: string): Promise<'shared' | 'saved' | 'cancelled'> {
  const file = new File([blob], filename, { type: 'application/pdf' })
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean }
  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)
  if (mobile && nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ title, files: [file] })
      return 'shared'
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled'
    }
  }
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob)
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
  return 'saved'
}
