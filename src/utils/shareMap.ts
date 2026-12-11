import { ROAD_HEX } from '@/types'
import { jpegToPdf, deliverPdf } from './exportApplyPdf'
import { pointAlong } from './geometry'

/**
 * 占道总图导出 PDF（版式对齐设计稿 lib/shareMap.ts）。
 *
 * 一张 A4 竖版：标题 +「单位 / 联系人 / 申请时间」表格 + 厂区总图 + 图例。
 * 总图上按当前筛选画路段底色、点位上贴气泡标注（单位、车辆、占道时间），
 * 与页面看到的着色、气泡同一份数据，导出的纸面件和屏幕不会对不上。
 */

const FONT = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif'

export interface OverviewRoad {
  /** 路段要素 id：气泡按它找里程基准 */
  id: string
  points: [number, number][]
  lengthM: number
  color: string
  /** 线宽（图幅单位）：取 roadBandWidth，正好盖住底图路带 */
  band: number
}

export interface OverviewMarker {
  id: string
  featureId: string
  atM: number
  color: string
}

export interface OverviewNote {
  id: string
  title: string
  detail: string
}

export interface OverviewPdfInput {
  /** 申请时段文案：12月12日 18:00 至 12月13日 18:00 */
  period: string
  unit: string
  contact: string
  baseSvg: string
  viewBox: string
  roads: OverviewRoad[]
  /** 底图上的路名注记：气泡避让用 */
  roadLabels: { name: string; x: number; y: number; angle: number }[]
  markers: OverviewMarker[]
  notes: OverviewNote[]
  /** 导出文件名（含 .pdf）；不传时按申请时段拼 */
  filename?: string
}

export async function exportOverviewPdf(input: OverviewPdfInput): Promise<'shared' | 'saved' | 'cancelled'> {
  const view = parseViewBox(input.viewBox)
  const mapSvg = buildMapSvg(input, view)
  const mapImage = await loadSvg(mapSvg)

  // 按设计稿固定 A4 竖版：地图按真实宽高比居中贴进表格，宁可上下留白也不拉伸/裁切
  const width = 1240
  const height = Math.round((width * 297) / 210)
  const pad = 32
  const tableX = pad
  const tableW = width - pad * 2
  const rowH = 40
  const legendH = 44
  const tableY = 64
  const mapH = height - tableY - rowH * 2 - legendH - pad

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#111'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `700 34px ${FONT}`
  ctx.fillText('每日临时占道申请总图', width / 2, 42)

  const labelW = 148
  const contactLabelW = 148
  const unitW = Math.round((tableW - labelW - contactLabelW) * 0.46)
  ctx.strokeStyle = '#222'
  ctx.lineWidth = 1.5
  ctx.strokeRect(tableX, tableY, tableW, rowH * 2 + mapH + legendH)
  hLine(ctx, tableX, tableY + rowH, tableW)
  hLine(ctx, tableX, tableY + rowH * 2, tableW)
  hLine(ctx, tableX, tableY + rowH * 2 + mapH, tableW)
  vLine(ctx, tableX + labelW, tableY, rowH)
  vLine(ctx, tableX + labelW + unitW, tableY, rowH)
  vLine(ctx, tableX + labelW + unitW + contactLabelW, tableY, rowH)
  vLine(ctx, tableX + labelW, tableY + rowH, rowH)
  vLine(ctx, tableX + labelW, tableY + rowH * 2 + mapH, legendH)

  cell(ctx, tableX, tableY, labelW, rowH, '单位', true)
  cell(ctx, tableX + labelW, tableY, unitW, rowH, input.unit || '—')
  cell(ctx, tableX + labelW + unitW, tableY, contactLabelW, rowH, '联系人', true)
  cell(
    ctx,
    tableX + labelW + unitW + contactLabelW,
    tableY,
    tableW - labelW - unitW - contactLabelW,
    rowH,
    input.contact,
  )
  cell(ctx, tableX, tableY + rowH, labelW, rowH, '申请时间', true)
  cell(ctx, tableX + labelW, tableY + rowH, tableW - labelW, rowH, input.period)

  // 地图按 viewBox 的真实宽高比贴进单元格，居中留白，不拉伸
  const mapY = tableY + rowH * 2
  const mapW = tableW - 2
  const mapBoxH = mapH - 2
  const mapAspect = view.h / view.w
  const drawW = mapBoxH / mapW > mapAspect ? mapW : mapBoxH / mapAspect
  const drawH = drawW * mapAspect
  ctx.drawImage(mapImage, tableX + 1 + (mapW - drawW) / 2, mapY + 1 + (mapBoxH - drawH) / 2, drawW, drawH)
  cell(ctx, tableX, mapY + mapH, labelW, legendH, '图例', true)
  drawLegend(ctx, tableX + labelW, mapY + mapH, tableW - labelW, legendH)

  const jpeg = dataUrlBytes(canvas.toDataURL('image/jpeg', 0.92))
  const blob = jpegToPdf(jpeg, canvas.width, canvas.height)
  const filename = input.filename || `每日临时占道申请总图 ${input.period}.pdf`
  return deliverPdf(blob, filename, `每日临时占道申请总图 ${input.period}`)
}

function buildMapSvg(input: OverviewPdfInput, view: { x: number; y: number; w: number; h: number }): string {
  const inner = input.baseSvg
    .replace(/^[\s\S]*?<svg[^>]*>/i, '')
    .replace(/<\/svg>\s*$/i, '')
  const roads = input.roads
    .map(
      (road) =>
        `<polyline points="${road.points.map((point) => point.join(',')).join(' ')}" fill="none" stroke="${road.color}" stroke-width="${road.band}" stroke-linecap="round" stroke-linejoin="round" />`,
    )
    .join('')
  const place = (marker: { featureId: string; atM: number }) => {
    const road = input.roads.find((item) => item.id === marker.featureId)
    if (!road || road.lengthM <= 0) return null
    const t = Math.min(1, Math.max(0, marker.atM / road.lengthM))
    return { xy: pointAlong(road.points, t) }
  }
  const callouts = input.notes.length
    ? layoutCallouts(input.markers, input.notes, place, view, obstaclesOf(input))
    : []
  const dots = input.markers
    .map((marker) => {
      const placed = place(marker)
      if (!placed) return ''
      const [cx, cy] = placed.xy
      return `<circle cx="${cx}" cy="${cy}" r="6" fill="#fff"/><circle cx="${cx}" cy="${cy}" r="4.2" fill="${marker.color}" stroke="#fff" stroke-width="1"/>`
    })
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(view.w * 4)}" height="${Math.round(view.h * 4)}" viewBox="${view.x} ${view.y} ${view.w} ${view.h}">${inner}${roads}${dots}${calloutsToSvg(callouts)}</svg>`
}

/* ------------------------------ 气泡标注排版 ------------------------------ */

interface CalloutBox {
  lines: string[]
  color: string
  mx: number
  my: number
  x: number
  y: number
  w: number
  h: number
}

/** A4 打印用的小字，气泡才能在总图上分开排 */
const PRINT = { title: 8, body: 7, step: 10, textTop: 10, padX: 3 }

function labelWidth(text: string, size: number): number {
  let width = 0
  for (const ch of text) width += ch.charCodeAt(0) > 255 ? size * 1.08 : size * 0.68
  return width
}

function calloutSize(lines: string[]): { w: number; h: number } {
  const w = Math.ceil(
    Math.max(...lines.map((line, index) => labelWidth(line, index === 0 ? PRINT.title : PRINT.body))) +
      PRINT.padX * 2,
  )
  const h = PRINT.textTop + (lines.length - 1) * PRINT.step + 4
  return { w, h }
}

function lineY(index: number): number {
  return PRINT.textTop + index * PRINT.step
}

function overlapArea(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

/** 底图注记占位框：只用于给气泡位置打分，压到路名会扣分 */
function obstaclesOf(input: OverviewPdfInput): { x: number; y: number; w: number; h: number }[] {
  return input.roadLabels.map((label) => {
    const len = label.name.length * 10 + 8
    const vertical = Math.abs(label.angle) > 45 && Math.abs(label.angle) < 135
    return vertical
      ? { x: label.x - 9, y: label.y - len / 2, w: 18, h: len }
      : { x: label.x - len / 2, y: label.y - 10, w: len, h: 18 }
  })
}

function layoutCallouts(
  markers: OverviewMarker[],
  notes: OverviewNote[],
  place: (marker: { featureId: string; atM: number }) => { xy: [number, number] } | null,
  view: { x: number; y: number; w: number; h: number },
  obstacles: { x: number; y: number; w: number; h: number }[],
): CalloutBox[] {
  const minX = view.x
  const minY = view.y
  const maxX = view.x + view.w
  const maxY = view.y + view.h
  const dotClear = 10
  const edge = 4
  const dots = markers.flatMap((marker) => {
    const placed = place(marker)
    return placed ? [{ x: placed.xy[0], y: placed.xy[1] }] : []
  })
  const boxes: CalloutBox[] = []
  const textRect = (box: { x: number; y: number; w: number; h: number }) => ({
    x: box.x + PRINT.padX,
    y: box.y + 2,
    w: Math.max(0, box.w - PRINT.padX * 2),
    h: Math.max(0, box.h - 4),
  })
  const hitsDot = (box: { x: number; y: number; w: number; h: number }) =>
    dots.some((dot) => {
      const px = Math.min(box.x + box.w, Math.max(box.x, dot.x))
      const py = Math.min(box.y + box.h, Math.max(box.y, dot.y))
      return Math.hypot(px - dot.x, py - dot.y) < dotClear
    })
  const textCover = (box: { x: number; y: number; w: number; h: number }) => {
    const mine = textRect(box)
    return boxes.reduce((sum, other) => sum + overlapArea(mine, textRect(other)), 0)
  }
  const inView = (box: { x: number; y: number; w: number; h: number }) =>
    box.x >= minX + edge && box.y >= minY + edge && box.x + box.w <= maxX - edge && box.y + box.h <= maxY - edge
  const slack = (box: { x: number; y: number; w: number; h: number }) => {
    let short = 0
    for (const other of boxes) {
      const gapX = Math.max(other.x - (box.x + box.w), box.x - (other.x + other.w))
      const gapY = Math.max(other.y - (box.y + box.h), box.y - (other.y + other.h))
      const clear = gapX >= 0 && gapY >= 0 ? Math.hypot(gapX, gapY) : Math.max(gapX, gapY)
      if (clear < 8) short += 8 - clear
    }
    return short
  }
  const dotGap = (box: { x: number; y: number; w: number; h: number }) => {
    let gap = Number.POSITIVE_INFINITY
    for (const dot of dots) {
      const px = Math.min(box.x + box.w, Math.max(box.x, dot.x))
      const py = Math.min(box.y + box.h, Math.max(box.y, dot.y))
      gap = Math.min(gap, Math.hypot(px - dot.x, py - dot.y))
    }
    return gap
  }
  const ordered = notes.slice().sort((a, b) => {
    const ma = markers.find((item) => item.id === a.id)
    const mb = markers.find((item) => item.id === b.id)
    const pa = ma ? place(ma) : null
    const pb = mb ? place(mb) : null
    if (!pa || !pb) return 0
    return pa.xy[1] - pb.xy[1] || pa.xy[0] - pb.xy[0]
  })
  for (const note of ordered) {
    const marker = markers.find((item) => item.id === note.id)
    if (!marker) continue
    const placed = place(marker)
    if (!placed) continue
    const mx = placed.xy[0]
    const my = placed.xy[1]
    const lines = note.detail ? [note.title, note.detail] : [note.title]
    const { w, h } = calloutSize(lines)
    // 用对象包一层：闭包里给 `let best` 赋值时 TS 会按初值 null 收窄成 never
    const pick: { best: { x: number; y: number; text: number; score: number } | null } = { best: null }
    const consider = (x: number, y: number, avoidDots: boolean) => {
      const box = { x: Math.round(x), y: Math.round(y), w, h }
      if (!inView(box)) return
      if (avoidDots && hitsDot(box)) return
      const text = textCover(box)
      if (pick.best && text > pick.best.text) return
      const beside = boxes.reduce((sum, other) => sum + overlapArea(box, other), 0)
      const cover = obstacles.reduce((sum, item) => sum + overlapArea(box, item), 0)
      const gap = dotGap(box)
      const dotPenalty = gap < dotClear ? (dotClear - gap) * 8 : 0
      const score =
        Math.hypot(box.x + w / 2 - mx, box.y + h / 2 - my) + beside * 0.01 + cover * 0.004 + dotPenalty + slack(box) * 3
      if (!pick.best || text < pick.best.text || score < pick.best.score) {
        pick.best = { x: box.x, y: box.y, text, score }
      }
    }
    for (const y of [my - dotClear - h, my + dotClear]) {
      for (let x = mx - w; x <= mx; x += 4) consider(x, y, true)
    }
    for (const x of [mx - dotClear - w, mx + dotClear]) {
      for (let y = my - h * 2; y <= my + h; y += 4) consider(x, y, true)
    }
    const columns = [minX + edge, maxX - edge - w]
    if (!pick.best || pick.best.text > 0) {
      for (const x of columns) {
        for (let y = minY + edge; y <= maxY - edge - h; y += 4) consider(x, y, true)
      }
    }
    if (!pick.best || pick.best.text > 0) {
      for (const x of columns) {
        for (let y = minY + edge; y <= maxY - edge - h; y += 4) consider(x, y, false)
      }
    }
    if (!pick.best || pick.best.text > 0) {
      for (let y = minY + edge; y <= maxY - edge - h; y += 8) {
        for (let x = minX + edge; x <= maxX - edge - w; x += 8) consider(x, y, false)
      }
    }
    if (!pick.best) continue
    boxes.push({ lines, color: marker.color, mx, my, x: pick.best.x, y: pick.best.y, w, h })
  }
  return boxes
}

function calloutAnchor(mx: number, my: number, x: number, y: number, w: number, h: number): [number, number] {
  return [Math.min(x + w, Math.max(x, mx)), Math.min(y + h, Math.max(y, my))]
}

function calloutsToSvg(boxes: CalloutBox[]): string {
  return boxes
    .map((box) => {
      const anchor = calloutAnchor(box.mx, box.my, box.x, box.y, box.w, box.h)
      const dx = anchor[0] - box.mx
      const dy = anchor[1] - box.my
      const dist = Math.hypot(dx, dy) || 1
      const line = `<line x1="${box.mx + (dx / dist) * 8}" y1="${box.my + (dy / dist) * 8}" x2="${anchor[0]}" y2="${anchor[1]}" stroke="${box.color}" stroke-width="1"/>`
      const rect = `<rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="4" fill="#fff" stroke="${box.color}" stroke-width="1"/>`
      const texts = box.lines
        .map((line, index) => {
          const esc = xml(line)
          return `<text x="${box.x + PRINT.padX}" y="${box.y + lineY(index)}" font-size="${index === 0 ? PRINT.title : PRINT.body}" font-weight="${index === 0 ? 700 : 400}" fill="${index === 0 ? box.color : '#3d4d66'}" font-family="Microsoft YaHei, PingFang SC, sans-serif">${esc}</text>`
        })
        .join('')
      return `<g>${line}${rect}${texts}</g>`
    })
    .join('')
}

/* ------------------------------ 画布绘制辅助 ------------------------------ */

function drawLegend(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const items = [
    { color: ROAD_HEX.full, label: '全幅' },
    { color: ROAD_HEX.half, label: '半幅' },
    { color: ROAD_HEX.free, label: '不占道' },
    { color: ROAD_HEX.conflict, label: '占道冲突' },
  ]
  const itemW = 132
  const start = x + (w - items.length * itemW) / 2
  ctx.font = `500 18px ${FONT}`
  ctx.textBaseline = 'middle'
  items.forEach((item, index) => {
    const ix = start + index * itemW
    ctx.fillStyle = item.color
    ctx.fillRect(ix, y + h / 2 - 7, 22, 14)
    ctx.strokeStyle = '#222'
    ctx.lineWidth = 1
    ctx.strokeRect(ix, y + h / 2 - 7, 22, 14)
    ctx.fillStyle = '#111'
    ctx.textAlign = 'left'
    ctx.fillText(item.label, ix + 28, y + h / 2)
  })
}

function cell(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  text: string,
  bold = false,
): void {
  ctx.fillStyle = '#111'
  ctx.font = `${bold ? 700 : 500} ${bold ? 20 : 22}px ${FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x + w / 2, y + h / 2)
}

function hLine(ctx: CanvasRenderingContext2D, x: number, y: number, w: number): void {
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + w, y)
  ctx.stroke()
}

function vLine(ctx: CanvasRenderingContext2D, x: number, y: number, h: number): void {
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x, y + h)
  ctx.stroke()
}

function xml(value: string): string {
  return value.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] || ch)
}

function dataUrlBytes(url: string): Uint8Array {
  const encoded = url.slice(url.indexOf(',') + 1)
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function loadSvg(svg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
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

function parseViewBox(viewBox: string): { x: number; y: number; w: number; h: number } {
  const parts = viewBox.trim().split(/[\s,]+/).map(Number)
  const w = Number.isFinite(parts[2]) && parts[2] > 0 ? parts[2] : 400
  const h = Number.isFinite(parts[3]) && parts[3] > 0 ? parts[3] : 286
  return {
    x: Number.isFinite(parts[0]) ? parts[0] : 0,
    y: Number.isFinite(parts[1]) ? parts[1] : 0,
    w,
    h,
  }
}
