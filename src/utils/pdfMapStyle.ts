import type { LiveShape } from './liveRoads'
import { vehicleLegends } from './mapLegends'
import {
  customLegendShapePoints,
  customLegendShapeVertices,
  isCustomLegendShape,
} from './legendShapes'
import { bubbleParts } from './bubbleText'
import { bubbleTailGeo } from './bubbleTail'
import { DEVICE_MARKER_OUTLINE_RATIO } from './roadBand'

/**
 * 导出 PDF 里地图元素的「页面同款」样式：
 * - 点位符号（□ ○ ◇ △ ☆ ◎）与画布图例符号用同一套形状定义；
 * - 车辆点位气泡统一按页面 .pin-bubble 的样式绘制（蓝色外框、白底、黑色文字、
 *   标题基础 400 / 高亮 700、副标题整行 700、两行行高 11、圆角 5、最小高 27）；
 * - 页面尺寸是 CSS 像素，PDF 画布按 ui 系数换算（详情 PDF 逻辑宽 794 → ui = 1，
 *   总图 PDF 画布宽 1240 → ui ≈ 1.56，保证两种纸面件上的字号观感一致）。
 */

export const PDF_FONT = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif'

/** 页面 .pin-bubble 的样式常量（CSS 像素），PDF 与页面共用这一份口径 */
export const PIN_BUBBLE_CSS = {
  titleSize: 11,
  bodySize: 10,
  lineHeight: 11,
  padX: 2,
  padY: 1,
  border: 1.2,
  radius: 5,
  minHeight: 27,
  leaderWidth: 1.2,
  borderColor: '#3B7CFF',
  bg: '#ffffff',
  text: '#000000',
  /** 气泡与点位图例之间的连线统一黑色 */
  leaderColor: '#000000',
} as const

export function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

/** 五角星顶点（与地图组件 starPoints 同一口径） */
export function starPoints(cx: number, cy: number, outer: number, inner: number): string {
  const points: string[] = []
  for (let i = 0; i < 10; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5
    const radius = i % 2 === 0 ? outer : inner
    points.push(`${(cx + Math.cos(angle) * radius).toFixed(2)},${(cy + Math.sin(angle) * radius).toFixed(2)}`)
  }
  return points.join(' ')
}

/**
 * PDF 贴图里的点位符号：与页面点位同一套车型形状（□ ○ ◇ △ ☆ ◎）与图例色。
 * 符号外加一圈白色描边线（只是描边，不加白色底圈），与页面点位外框一致。
 * r = 符号半宽（外接框宽 2r），各形状按外接宽度归一化。
 */
export function deviceShapeSvg(
  shape: LiveShape,
  color: string,
  cx: number,
  cy: number,
  r: number,
  outline = r * DEVICE_MARKER_OUTLINE_RATIO,
): string {
  const fill = `fill="${color}"`
  const stroke =
    outline > 0 ? ` stroke="#ffffff" stroke-width="${outline.toFixed(2)}" stroke-linejoin="round"` : ''
  if (shape === 'square') {
    return `<rect x="${(cx - r).toFixed(2)}" y="${(cy - r).toFixed(2)}" width="${(r * 2).toFixed(2)}" height="${(r * 2).toFixed(2)}" rx="${(r * 0.18).toFixed(2)}" ${fill}${stroke}/>`
  }
  if (shape === 'diamond') {
    return `<polygon points="${cx},${(cy - r).toFixed(2)} ${(cx + r).toFixed(2)},${cy} ${cx},${(cy + r).toFixed(2)} ${(cx - r).toFixed(2)},${cy}" ${fill}${stroke}/>`
  }
  if (shape === 'triangle') {
    const top = r * 1.05
    const bottom = r * 0.83
    return `<polygon points="${cx},${(cy - top).toFixed(2)} ${(cx + r).toFixed(2)},${(cy + bottom).toFixed(2)} ${(cx - r).toFixed(2)},${(cy + bottom).toFixed(2)}" ${fill}${stroke}/>`
  }
  if (shape === 'star') {
    return `<polygon points="${starPoints(cx, cy, r, r * 0.426)}" ${fill}${stroke}/>`
  }
  if (isCustomLegendShape(shape)) {
    return `<polygon points="${customLegendShapePoints(shape, cx, cy, r)}" ${fill}${stroke}/>`
  }
  if (shape === 'target') {
    return (
      `<circle cx="${cx}" cy="${cy}" r="${r.toFixed(2)}" ${fill}${stroke}/>` +
      `<circle cx="${cx}" cy="${cy}" r="${(r * 0.596).toFixed(2)}" fill="#ffffff"/>` +
      `<circle cx="${cx}" cy="${cy}" r="${(r * 0.288).toFixed(2)}" fill="${color}"/>`
    )
  }
  return `<circle cx="${cx}" cy="${cy}" r="${r.toFixed(2)}" ${fill}${stroke}/>`
}

/** 按高亮片段逐段画一行文字（标题：普通 400 / 高亮 700；副标题整行 700；颜色统一黑色） */
function paintRunsAt(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  midY: number,
  size: number,
  baseWeight: number,
  baseColor: string,
  hlColor: string,
): void {
  let cursor = x
  for (const part of bubbleParts(text)) {
    ctx.font = `${part.hl ? 700 : baseWeight} ${size}px ${PDF_FONT}`
    ctx.fillStyle = part.hl ? hlColor : baseColor
    ctx.fillText(part.text, cursor, midY)
    cursor += ctx.measureText(part.text).width
  }
}

/** 与页面 DOM 量宽同一口径：标题基础 400、时间 / 幅别高亮 700；副标题整行 700 */
function measureRuns(
  ctx: CanvasRenderingContext2D,
  text: string,
  size: number,
  baseWeight: number,
  hlWeight: number,
): number {
  let width = 0
  for (const part of bubbleParts(text)) {
    ctx.font = `${part.hl ? hlWeight : baseWeight} ${size}px ${PDF_FONT}`
    width += ctx.measureText(part.text).width
  }
  return width
}

export interface PinBubbleSize {
  w: number
  h: number
  titleW: number
  subW: number
}

/**
 * 车辆点位气泡尺寸：与页面 .pin-bubble 的计算一致
 *   w = ceil(max(标题宽, 副标题宽) + 左右内边距 + 左右描边 + 1)
 *   h = max(30, ceil(行数 × 12 + 上下内边距 + 上下描边))
 */
export function measurePinBubble(
  ctx: CanvasRenderingContext2D,
  title: string,
  subtitle: string,
  ui = 1,
): PinBubbleSize {
  const c = PIN_BUBBLE_CSS
  const titleW = measureRuns(ctx, title, c.titleSize * ui, 400, 700)
  const subW = subtitle ? measureRuns(ctx, subtitle, c.bodySize * ui, 700, 700) : 0
  const chrome = c.padX * 2 * ui + c.border * 2 * ui + 1 * ui
  const lines = subtitle ? 2 : 1
  const minH = c.minHeight * ui
  const contentH = Math.ceil(lines * c.lineHeight * ui + c.padY * 2 * ui + c.border * 2 * ui)
  return {
    w: Math.ceil(Math.max(titleW, subW) + chrome),
    h: Math.max(minH, contentH),
    titleW,
    subW,
  }
}

export interface PinCalloutRect {
  x: number
  y: number
  w: number
  h: number
}

export interface PinCalloutPaint extends PinCalloutRect {
  markerColor: string
  title: string
  subtitle: string
  /** 气泡框描边色：不传沿用统一蓝色；总图劳务视角按单据状态传入（待审批橙 / 预审批蓝 / 已审批绿） */
  borderColor?: string
  ui?: number
  /** 引线端点（与 box 同一坐标系）：页面 .pin-links 同款黑色圆头细线 */
  leader?: { x1: number; y1: number; x2: number; y2: number } | null
  /** 是否加页面同款浅阴影（默认加） */
  shadow?: boolean
}

/**
 * 画一个页面 .pin-bubble 同款气泡（可选带黑色引线）：
 * 蓝色外框 1.2px + 白底 + 圆角 5 + 轻阴影；标题黑色（400 普通 / 700 高亮），
 * 副标题黑色整行 700；两行行高 12，整体在最小高 30 内垂直居中。
 * 带引线时气泡框与平滑尾角合成一条闭合轮廓（与页面 .pin-bubble-tail 共用同一路径）：
 * 白底填充 + 统一蓝色描边，尾根与边框切线连续；不画主题色外晕、强调线或交汇圆点。
 */
export function paintPinCallout(ctx: CanvasRenderingContext2D, args: PinCalloutPaint): void {
  const ui = args.ui ?? 1
  const c = PIN_BUBBLE_CSS
  // 默认统一蓝色外框；总图劳务视角按单据审批状态传入对应状态色（与页面气泡框同口径）
  const borderColor = args.borderColor || c.borderColor
  const border = c.border * ui
  const radius = c.radius * ui
  const lineH = c.lineHeight * ui
  const padX = c.padX * ui
  const padY = c.padY * ui

  const geo = (() => {
    if (!args.leader) return null
    const dx = args.leader.x2 - args.leader.x1
    const dy = args.leader.y2 - args.leader.y1
    const len = Math.hypot(dx, dy)
    const lenCss = len / ui
    if (lenCss <= 0.5) return null
    const ux = dx / len
    const uy = dy / len
    // 尾角轮廓与页面共用：换回未缩放的 CSS 像素坐标系（相对气泡外框左上角）
    const tail = bubbleTailGeo({
      w: args.w / ui,
      h: args.h / ui,
      border: c.border,
      radius: c.radius,
      leader: {
        x1: (args.leader.x1 - args.x) / ui,
        y1: (args.leader.y1 - args.y) / ui,
        x2: (args.leader.x2 - args.x) / ui,
        y2: (args.leader.y2 - args.y) / ui,
      },
    })
    if (!tail) return null
    return { x1: args.leader.x1, y1: args.leader.y1, ux, uy, len, lenCss, tail }
  })()

  // 连线：黑色圆头细线，只画本体，靠气泡一端不再叠主题色强调段 / 高亮
  if (args.leader && geo) {
    ctx.save()
    ctx.strokeStyle = c.leaderColor
    ctx.lineWidth = c.leaderWidth * ui
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(args.leader.x1, args.leader.y1)
    ctx.lineTo(args.leader.x2, args.leader.y2)
    ctx.stroke()
    ctx.restore()
  }

  if (geo) {
    // 气泡框 + 平滑尾角：一条闭合轮廓，白底（带轻阴影）+ 统一蓝色描边
    ctx.save()
    ctx.translate(args.x, args.y)
    ctx.scale(ui, ui)
    const outline = new Path2D(geo.tail.outline)
    ctx.save()
    if (args.shadow !== false) {
      ctx.shadowColor = 'rgba(20, 40, 70, 0.16)'
      ctx.shadowBlur = 6
      ctx.shadowOffsetY = 2
    }
    ctx.fillStyle = c.bg
    ctx.fill(outline)
    ctx.restore()
    ctx.strokeStyle = borderColor
    ctx.lineWidth = c.border
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.stroke(outline)
    ctx.restore()
  } else {
    // 无连线气泡：圆角矩形 + 蓝色外框
    ctx.save()
    if (args.shadow !== false) {
      ctx.shadowColor = 'rgba(20, 40, 70, 0.16)'
      ctx.shadowBlur = 6 * ui
      ctx.shadowOffsetY = 2 * ui
    }
    ctx.fillStyle = c.bg
    roundRectPath(ctx, args.x, args.y, args.w, args.h, radius)
    ctx.fill()
    ctx.restore()

    ctx.save()
    ctx.strokeStyle = borderColor
    ctx.lineWidth = border
    roundRectPath(ctx, args.x, args.y, args.w, args.h, radius)
    ctx.stroke()
    ctx.restore()
  }

  // 文字：两行（标题 + 副标题）在框内垂直居中，全黑
  const lines = args.subtitle ? 2 : 1
  const innerTop = args.y + border + padY
  const innerH = args.h - border * 2 - padY * 2
  const blockH = lines * lineH
  const top = innerTop + Math.max(0, (innerH - blockH) / 2)
  const tx = args.x + border + padX
  ctx.save()
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  paintRunsAt(ctx, args.title, tx, top + lineH / 2, c.titleSize * ui, 400, c.text, c.text)
  if (args.subtitle) {
    paintRunsAt(ctx, args.subtitle, tx, top + lineH + lineH / 2, c.bodySize * ui, 700, c.text, c.text)
  }
  ctx.restore()
}

/** 画布图例符号：与 DeviceShapeGlyph.vue 的 16×16 记号逐点一致 */
export function paintDeviceGlyph(
  ctx: CanvasRenderingContext2D,
  shape: LiveShape,
  color: string,
  cx: number,
  cy: number,
  size: number,
): void {
  const s = size / 16
  const X = (x: number) => cx + (x - 8) * s
  const Y = (y: number) => cy + (y - 8) * s
  const poly = (pts: [number, number][]) => {
    ctx.beginPath()
    pts.forEach(([px, py], index) => {
      if (index === 0) ctx.moveTo(X(px), Y(py))
      else ctx.lineTo(X(px), Y(py))
    })
    ctx.closePath()
    ctx.fill()
  }
  ctx.save()
  ctx.fillStyle = color
  if (shape === 'square') {
    roundRectPath(ctx, X(3), Y(3), 10 * s, 10 * s, 1 * s)
    ctx.fill()
  } else if (shape === 'diamond') {
    poly([[8, 1.8], [14.2, 8], [8, 14.2], [1.8, 8]])
  } else if (shape === 'triangle') {
    poly([[8, 2.2], [14.2, 13.4], [1.8, 13.4]])
  } else if (shape === 'star') {
    poly([
      [8, 1.4], [9.7, 5.65], [14.28, 5.96], [10.76, 8.9], [11.88, 13.34],
      [8, 10.9], [4.12, 13.34], [5.24, 8.9], [1.72, 5.96], [6.3, 5.65],
    ])
  } else if (isCustomLegendShape(shape)) {
    const vertices = customLegendShapeVertices(shape, 8, 8, 6.4)
    if (vertices) {
      ctx.beginPath()
      vertices.forEach(([px, py], index) => {
        if (index === 0) ctx.moveTo(X(px), Y(py))
        else ctx.lineTo(X(px), Y(py))
      })
      ctx.closePath()
      ctx.fill()
    }
  } else if (shape === 'target') {
    ctx.beginPath(); ctx.arc(cx, cy, 5.4 * s, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.beginPath(); ctx.arc(cx, cy, 3.3 * s, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = color
    ctx.beginPath(); ctx.arc(cx, cy, 1.7 * s, 0, Math.PI * 2); ctx.fill()
  } else {
    ctx.beginPath(); ctx.arc(cx, cy, 5.4 * s, 0, Math.PI * 2); ctx.fill()
  }
  ctx.restore()
}

export interface DeviceLegendItemLayout {
  name: string
  shape: LiveShape
  color: string
  glyphX: number
  textX: number
  textW: number
}

export interface DeviceLegendLayout {
  items: DeviceLegendItemLayout[]
  width: number
  glyph: number
  font: number
  gapGlyphText: number
  gapColumn: number
}

/** 车辆图例排布：读取 /api/meta 启用配置，与页面 .device-legend 同序、同形、同色 */
export function layoutDeviceLegend(
  ctx: CanvasRenderingContext2D,
  ui = 1,
  columnGap = 9,
): DeviceLegendLayout {
  const glyph = 13 * ui
  const font = 12 * ui
  const gapGlyphText = 4 * ui
  const gapColumn = columnGap * ui
  ctx.save()
  ctx.font = `500 ${font}px ${PDF_FONT}`
  const items: DeviceLegendItemLayout[] = []
  const legends = vehicleLegends()
  let cursor = 0
  legends.forEach((item, index) => {
    const textW = ctx.measureText(item.name).width
    items.push({
      name: item.name,
      shape: item.shape,
      color: item.color,
      glyphX: cursor,
      textX: cursor + glyph + gapGlyphText,
      textW,
    })
    cursor += glyph + gapGlyphText + textW + (index < legends.length - 1 ? gapColumn : 0)
  })
  ctx.restore()
  return { items, width: cursor, glyph, font, gapGlyphText, gapColumn }
}

export function paintDeviceLegendItems(
  ctx: CanvasRenderingContext2D,
  layout: DeviceLegendLayout,
  startX: number,
  midY: number,
  textColor = '#1c2430',
): void {
  ctx.save()
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.font = `500 ${layout.font}px ${PDF_FONT}`
  ctx.fillStyle = textColor
  for (const item of layout.items) {
    paintDeviceGlyph(ctx, item.shape, item.color, startX + item.glyphX + layout.glyph / 2, midY, layout.glyph)
    ctx.fillText(item.name, startX + item.textX, midY)
  }
  ctx.restore()
}

/**
 * 页面 .vehicle-legend.map-legend.device-legend 同款图例胶囊：
 * 半透明白底 + 圆角 10 + 轻阴影，六类车型符号与名称居中。
 */
export function paintDeviceLegendPill(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  ui: number,
  maxWidth?: number,
): void {
  if (!vehicleLegends().length) return
  const layout = layoutDeviceLegend(ctx, ui)
  const padX = 8 * ui
  let pillW = layout.width + padX * 2
  let scale = 1
  if (maxWidth && pillW > maxWidth) {
    scale = maxWidth / pillW
    pillW = maxWidth
  }
  const pillH = 26 * ui * scale
  ctx.save()
  ctx.shadowColor = 'rgba(20, 40, 80, 0.12)'
  ctx.shadowBlur = 8 * ui * scale
  ctx.shadowOffsetY = 2 * ui * scale
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)'
  roundRectPath(ctx, cx - pillW / 2, cy - pillH / 2, pillW, pillH, 10 * ui * scale)
  ctx.fill()
  ctx.restore()
  if (scale !== 1) {
    // 极窄时整体等比缩进胶囊（正常 PDF 宽度下不会触发）
    const inner = layoutDeviceLegend(ctx, ui * scale)
    paintDeviceLegendItems(ctx, inner, cx - inner.width / 2, cy)
    return
  }
  paintDeviceLegendItems(ctx, layout, cx - layout.width / 2, cy)
}
