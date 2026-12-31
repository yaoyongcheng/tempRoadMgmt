import { jpegToPdf, deliverPdf, type BuiltPdf } from './exportApplyPdf'
import { pointAlong } from './geometry'
import { DEVICE_MARKER_OUTLINE_RATIO, DEVICE_MARKER_SCALE } from './roadBand'
import { roadLegends } from './mapLegends'
import { layoutBubbles, type BubbleBounds, type BubbleRect, type BubbleSpec } from './bubbleLayout'
import type { LiveShape } from './liveRoads'
import {
  deviceShapeSvg,
  layoutDeviceLegend,
  measurePinBubble,
  paintDeviceGlyph,
  paintDeviceLegendItems,
  paintPinCallout,
  PDF_FONT,
} from './pdfMapStyle'

/**
 * 占道总图导出 PDF（版式对齐设计稿 lib/shareMap.ts）。
 *
 * 一张 A4 横版：标题 +「单位 / 联系人 / 申请时间」表格 + 厂区总图 + 图例。
 * 总图上按当前筛选画路段底色、点位上贴气泡标注（单位、车辆、占道时段），
 * 与页面看到的着色、气泡、点位形状是同一份数据与同一套样式：
 *   - 路段只给 full / half / conflict 上色（不占道的路保留底图原本绿色）；
 *   - 点位按车型画 □ ○ ◇ △ ☆ ◎ 并用车型图例色；
 *   - 气泡沿用页面 .pin-bubble 样式（外框默认蓝色、劳务视角按审批状态着色，平滑尾角轮廓、白底、黑色文字、标题 400/700、副标题 700）；
 *   - 图例跟随当前筛选档：全部占道 / 冲突占道为六类车型，仅显示道路为全幅 / 半幅 / 不占道。
 */

const FONT = PDF_FONT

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
  /** 点位形状：按车型画 □ ○ ◇ △ ☆ ◎（与页面点位一致） */
  shape?: LiveShape
}

export interface OverviewNote {
  id: string
  title: string
  subtitle: string
  /** 气泡框描边色：劳务视角按单据审批状态传入；不传沿用统一蓝色 */
  borderColor?: string
}

export type OverviewLegendMode = 'device' | 'roads'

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
  /** 图例样式：全部占道 / 冲突占道 → 六类车型；仅显示道路 → 全幅 / 半幅 / 不占道 */
  legend?: OverviewLegendMode
  /** 导出文件名（含 .pdf）；不传时按申请时段拼 */
  filename?: string
}

export async function buildOverviewPdf(input: OverviewPdfInput): Promise<BuiltPdf> {
  const view = parseViewBox(input.viewBox)

  // A4 横向（宽 297mm × 高 210mm）：地图按真实宽高比居中贴进单元格，宁可左右留白也不拉伸/裁切；
  // 画布 1754×1240 与竖版保持同一像素密度（不放大字号/气泡），只把页面转过来
  const width = 1754
  const height = 1240
  const pad = 32
  const tableX = pad
  const tableW = width - pad * 2
  const rowH = 40
  const legendH = 44
  const tableY = 64
  const mapH = height - tableY - rowH * 2 - legendH - pad

  // 地图贴放位置先算出来：气泡按同一套坐标换算到画布像素
  const mapY = tableY + rowH * 2
  const mapW = tableW - 2
  const mapBoxH = mapH - 2
  const mapAspect = view.h / view.w
  const drawW = mapBoxH / mapW > mapAspect ? mapW : mapBoxH / mapAspect
  const drawH = drawW * mapAspect
  const mapRect = {
    x: tableX + 1 + (mapW - drawW) / 2,
    y: mapY + 1 + (mapBoxH - drawH) / 2,
    w: drawW,
    h: drawH,
  }
  // 画布宽 1754 对应 A4 横向 ≈ 1123 逻辑像素；气泡 / 图例按页面 CSS 尺寸 × ui 统一等比放大
  // （ui ≈ 1.56，与竖版 1240/794 一致，纸面字号与竖版相同）
  const ui = width / 1123

  const mapSvg = buildMapSvg(input, view)
  const mapImage = await loadSvg(mapSvg)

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

  // 地图按 viewBox 的真实宽高比贴进单元格，不拉伸
  ctx.drawImage(mapImage, mapRect.x, mapRect.y, mapRect.w, mapRect.h)
  cell(ctx, tableX, mapY + mapH, labelW, legendH, '图例', true)
  drawLegend(ctx, tableX + labelW, mapY + mapH, tableW - labelW, legendH, input.legend ?? 'device', ui)
  // 点位气泡最后画：与页面总图同一套样式与文案，按布局算法避开点位、气泡与底图注记；
  // 边界限定在表格的地图单元格内（四边 4px 安全边）：不压表格其它行文字、不越出表格框，
  // 也不压到图例 / 纸边
  const calloutBounds = {
    minX: tableX + 4,
    minY: mapY + 4,
    maxX: tableX + tableW - 4,
    maxY: mapY + mapH - 4,
  }
  paintCallouts(ctx, input, view, mapRect, ui, calloutBounds)

  const dataUrl = canvas.toDataURL('image/jpeg', 0.92)
  const jpeg = dataUrlBytes(dataUrl)
  const blob = jpegToPdf(jpeg, canvas.width, canvas.height)
  const filename = input.filename || `每日临时占道申请总图 ${input.period}.pdf`
  return {
    blob,
    filename,
    title: `每日临时占道申请总图 ${input.period}`,
    dataUrl,
    width: canvas.width,
    height: canvas.height,
    orientation: 'landscape',
  }
}

/** 兼容旧调用：生成后直接走系统分享 / 下载（不经过预览层） */
export async function exportOverviewPdf(
  input: OverviewPdfInput,
): Promise<'shared' | 'saved' | 'cancelled'> {
  const built = await buildOverviewPdf(input)
  return deliverPdf(built.blob, built.filename, built.title)
}

function buildMapSvg(input: OverviewPdfInput, view: { x: number; y: number; w: number; h: number }): string {
  const inner = input.baseSvg
    .replace(/^[\s\S]*?<svg[^>]*>/i, '')
    .replace(/<\/svg>\s*$/i, '')
  const roads = input.roads
    .map((road) => {
      // 与页面 SiteMapView 一致：整条原始折线 + 圆头圆角，线宽等于底图绿带宽度，
      // 端点与弯道外角逐点盖住底图路带，不再内缩/切平头露绿。
      const points = road.points.map((point) => point.join(',')).join(' ')
      return `<polyline points="${points}" fill="none" stroke="${road.color}" stroke-width="${road.band}" stroke-linecap="round" stroke-linejoin="round"/>`
    })
    .join('')
  const place = (marker: { featureId: string; atM: number }) => {
    const road = input.roads.find((item) => item.id === marker.featureId)
    if (!road || road.lengthM <= 0) return null
    const t = Math.min(1, Math.max(0, marker.atM / road.lengthM))
    return { xy: pointAlong(road.points, t), road }
  }
  const dots = input.markers
    .map((marker) => {
      const placed = place(marker)
      if (!placed) return ''
      const [cx, cy] = placed.xy
      // 与页面点位同一套车型形状与图例色；尺寸 = 路带宽 × 1.2（符号半宽）
      const r = ((placed.road.band ?? 4) * DEVICE_MARKER_SCALE) / 2
      return deviceShapeSvg(marker.shape ?? 'circle', marker.color, cx, cy, r)
    })
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(view.w * 4)}" height="${Math.round(view.h * 4)}" viewBox="${view.x} ${view.y} ${view.w} ${view.h}">${inner}${roads}${dots}</svg>`
}

/* ------------------------------ 气泡标注（画布像素） ------------------------------ */

/**
 * 底图注记占位框：只用于给气泡位置打分，压到路名会扣分。
 * 坐标是 viewBox 单位，画气泡前统一换算成画布像素。
 */
function obstaclesOf(input: OverviewPdfInput): BubbleRect[] {
  return input.roadLabels.map((label) => {
    const len = label.name.length * 10 + 8
    const vertical = Math.abs(label.angle) > 45 && Math.abs(label.angle) < 135
    return vertical
      ? { x: label.x - 9, y: label.y - len / 2, w: 18, h: len }
      : { x: label.x - len / 2, y: label.y - 10, w: len, h: 18 }
  })
}

function paintCallouts(
  ctx: CanvasRenderingContext2D,
  input: OverviewPdfInput,
  view: { x: number; y: number; w: number; h: number },
  rect: { x: number; y: number; w: number; h: number },
  ui: number,
  bounds: BubbleBounds,
): void {
  if (!input.markers.length || !input.notes.length) return
  const scale = rect.w / Math.max(0.01, view.w)
  const notes = new Map(input.notes.map((note) => [note.id, note]))
  const roads = new Map(input.roads.map((road) => [road.id, road]))

  const markers: {
    id: string
    color: string
    x: number
    y: number
    tangent: [number, number]
    /** 图例符号在纸面上的实际半径：连线贴到符号外缘 */
    tipR: number
  }[] = []
  for (const marker of input.markers) {
    if (!notes.has(marker.id)) continue
    const road = roads.get(marker.featureId)
    if (!road || road.lengthM <= 0) continue
    const ratio = Math.min(1, Math.max(0, marker.atM / road.lengthM))
    const [vx, vy] = pointAlong(road.points, ratio)
    const x = rect.x + (vx - view.x) * scale
    const y = rect.y + (vy - view.y) * scale
    // 与页面 pinBubbleViews 同一套方向偏好：按点位处路段走向决定气泡走上下还是左右
    const before = pointAlong(road.points, Math.max(0, ratio - 0.02))
    const after = pointAlong(road.points, Math.min(1, ratio + 0.02))
    // 符号实际外缘：车型线段半径 + 白色外框描边（三角顶点略高 1.05 倍）
    const markerR = ((road.band ?? 4) * DEVICE_MARKER_SCALE) / 2
    markers.push({
      id: marker.id,
      color: marker.color,
      x,
      y,
      tangent: [after[0] - before[0], after[1] - before[1]],
      tipR:
        markerR *
        ((marker.shape === 'triangle' ? 1.05 : 1) + DEVICE_MARKER_OUTLINE_RATIO / 2) *
        scale,
    })
  }
  if (!markers.length) return

  const dots = markers.map((marker) => ({
    id: marker.id,
    x: marker.x,
    y: marker.y,
    // 与页面一致的避让半径（页面 10px @390 宽，按纸张逻辑宽度等比放大）
    r: 10 * ui,
    tipR: marker.tipR,
  }))

  const specs: BubbleSpec[] = markers.map((marker) => {
    const note = notes.get(marker.id)
    const size = measurePinBubble(ctx, note?.title ?? '', note?.subtitle ?? '', ui)
    return {
      id: marker.id,
      x: marker.x,
      y: marker.y,
      w: Math.min(size.w, Math.max(160 * ui, bounds.maxX - bounds.minX - 8)),
      h: size.h,
      tangent: marker.tangent,
    }
  })

  const obstacles = obstaclesOf(input).map((item) => ({
    x: rect.x + (item.x - view.x) * scale,
    y: rect.y + (item.y - view.y) * scale,
    w: item.w * scale,
    h: item.h * scale,
  }))

  // 边界是地图单元格内部：气泡不会排到表格其它行或表格框之外，
  // 也不会压到表头 / 图例；留白足够空旷，密集点位也不会互相叠压
  const placed = layoutBubbles(specs, dots, bounds, {
    inset: 0,
    gap: 9 * ui,
    leaderInset: 6 * ui,
    spacing: 4 * ui,
    obstacles,
  })
  const markerById = new Map(markers.map((marker) => [marker.id, marker]))
  ctx.save()
  for (const box of placed) {
    const marker = markerById.get(box.id)
    const note = notes.get(box.id)
    if (!marker || !note) continue
    paintPinCallout(ctx, {
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      markerColor: marker.color,
      title: note.title,
      subtitle: note.subtitle,
      borderColor: note.borderColor,
      ui,
      leader: box.leader,
    })
  }
  ctx.restore()
}

/* ------------------------------ 画布绘制辅助 ------------------------------ */

function drawLegend(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  mode: OverviewLegendMode,
  ui: number,
): void {
  const midY = y + h / 2
  if (mode === 'device') {
    // 与页面「全部占道 / 冲突占道」图例一致：六类车型符号（□ ○ ◇ △ ☆ ◎）+ 名称
    const layout = layoutDeviceLegend(ctx, ui, 16)
    paintDeviceLegendItems(ctx, layout, x + (w - layout.width) / 2, midY)
    return
  }
  // 与页面「仅显示道路」图例一致：读取启用配置中的道路图例（不含占道冲突）
  const items = roadLegends(false)
  if (!items.length) return
  const glyph = 12 * ui
  const font = 12 * ui
  const gapGlyphText = 4 * ui
  const gapColumn = 18 * ui
  ctx.save()
  ctx.font = `500 ${font}px ${FONT}`
  const widths = items.map((item) => ctx.measureText(item.name).width)
  const total =
    items.reduce((sum, _item, index) => sum + glyph + gapGlyphText + widths[index], 0) +
    gapColumn * (items.length - 1)
  let cursor = x + (w - total) / 2
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  items.forEach((item, index) => {
    paintDeviceGlyph(ctx, item.shape, item.color, cursor + glyph / 2, midY, glyph)
    ctx.fillStyle = '#1c2430'
    ctx.font = `500 ${font}px ${FONT}`
    ctx.fillText(item.name, cursor + glyph + gapGlyphText, midY)
    cursor += glyph + gapGlyphText + widths[index] + gapColumn
  })
  ctx.restore()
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
