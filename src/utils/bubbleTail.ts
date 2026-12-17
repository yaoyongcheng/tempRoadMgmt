/**
 * 气泡与连线交汇处的「尾形外框」几何（页面 SiteMapView 与 PDF paintPinCallout 共用）。
 *
 * 参考对话气泡的外框处理：气泡外框在连线接入点不再直接切过，而是顺延成一小段
 * 尾形轮廓把连线接入点包住 —— 白色内底 + 与原边框同色同宽的描边，构成连续外框。
 *
 * 坐标约定：以气泡外框（border-box）左上角为原点的 CSS 像素；SVG 与 Canvas 均可直接使用。
 */

export interface BubbleTailLeader {
  x1: number
  y1: number
  x2: number
  y2: number
}

export interface BubbleTailOptions {
  /** 气泡外框尺寸（含描边） */
  w: number
  h: number
  /** 描边宽度 */
  border: number
  /** 外框圆角半径（含描边，与 .pin-bubble 的 border-radius 一致） */
  radius: number
  /** 连线端点（相对气泡外框左上角） */
  leader: BubbleTailLeader
}

export interface BubbleTailGeo {
  /** 闭合的白底填充路径：尾形内部 + 盖住原边框在尾根处的一段 */
  fill: string
  /** 开放的描边路径：原边框在尾根处顺延成尾形轮廓，与气泡外框同色同宽 */
  stroke: string
  /** 连线在尾尖处的位置：主题色强调段从这里开始 */
  tip: { x: number; y: number }
  /** 气泡外边界接入点到尾尖的沿连线距离 */
  length: number
}

/** 尾根半宽 / 尾长上限 / 最小尾长 / 尾尖距点位端点的余量（CSS 像素）
 *  尾形适当加大，使「外框顺延包住连线」的连续轮廓清晰可辨，同时不压到点位符号。 */
const TAIL_BASE_HALF = 5.2
const TAIL_LENGTH = 7.8
const TAIL_MIN_LENGTH = 2.4
const TAIL_TIP_GAP = 1
/** 覆盖原边框时越过描边中线的额外深度 */
const COVER_DEPTH = 0.8
/** 尾根覆盖段沿圆角采样的段数 */
const ARC_SAMPLES = 8

const round2 = (value: number): number => Math.round(value * 100) / 100
const xy = (x: number, y: number): string => `${round2(x)} ${round2(y)}`

interface BoundarySample {
  x: number
  y: number
  /** 顺时针切向（单位向量） */
  tx: number
  ty: number
  /** 外法线（单位向量） */
  nx: number
  ny: number
}

/**
 * 描边中线（外框内缩 inset、圆角半径 radius - inset）的圆角矩形边界参数化：
 * 从顶边左端起顺时针，返回按弧长查询的点、切向与外法线。
 */
function createBoundary(w: number, h: number, inset: number, radius: number) {
  const left = inset
  const top = inset
  const right = w - inset
  const bottom = h - inset
  const rc = Math.max(0, radius - inset)
  const sw = Math.max(0, right - left - rc * 2)
  const sh = Math.max(0, bottom - top - rc * 2)
  const al = (Math.PI / 2) * rc

  const sTR = sw
  const sRight = sTR + al
  const sBR = sRight + sh
  const sBottom = sBR + al
  const sBL = sBottom + sw
  const sLeft = sBL + al
  const sTL = sLeft + sh
  const total = sTL + al

  const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
  const arc = (cx: number, cy: number, from: number, t: number): BoundarySample => {
    const theta = from + (rc > 0 ? t / rc : 0)
    const cos = Math.cos(theta)
    const sin = Math.sin(theta)
    return {
      x: cx + rc * cos,
      y: cy + rc * sin,
      tx: -sin,
      ty: cos,
      nx: cos,
      ny: sin,
    }
  }

  const at = (raw: number): BoundarySample => {
    const s = total > 0 ? ((raw % total) + total) % total : 0
    if (s < sTR) {
      return { x: left + rc + s, y: top, tx: 1, ty: 0, nx: 0, ny: -1 }
    }
    if (s < sRight) return arc(right - rc, top + rc, -Math.PI / 2, s - sTR)
    if (s < sBR) {
      return { x: right, y: top + rc + (s - sRight), tx: 0, ty: 1, nx: 1, ny: 0 }
    }
    if (s < sBottom) return arc(right - rc, bottom - rc, 0, s - sBR)
    if (s < sBL) {
      return { x: right - rc - (s - sBottom), y: bottom, tx: -1, ty: 0, nx: 0, ny: 1 }
    }
    if (s < sLeft) return arc(left + rc, bottom - rc, Math.PI / 2, s - sBL)
    if (s < sTL) {
      return { x: left, y: bottom - rc - (s - sLeft), tx: 0, ty: -1, nx: -1, ny: 0 }
    }
    return arc(left + rc, top + rc, Math.PI, s - sTL)
  }

  /** 某条外侧边上的点（已在描边中线上）对应的边界弧长参数 */
  const paramOnSide = (nx: number, ny: number, px: number, py: number): number => {
    if (nx > 0) return sRight + clamp(py - (top + rc), 0, sh)
    if (nx < 0) return sLeft + clamp(bottom - rc - py, 0, sh)
    if (ny < 0) return clamp(px - (left + rc), 0, sw)
    return sBottom + clamp(right - rc - px, 0, sw)
  }

  return { at, paramOnSide, total }
}

/**
 * 计算尾形外框路径。
 *
 * 轮廓构造：
 * - 接入边取 leader 起点所在的气泡外框边，外法线 n 与切向 t 均为轴对齐；
 * - 尾根从接入点沿「描边中线」的圆角矩形边界前后各取 TAIL_BASE_HALF 弧长 ——
 *   落在直边上就沿直边，靠近圆角时自然顺着圆角走，不会越出真实轮廓；
 *   尾根起点落回原边框的描边中线（距外边界 border/2），描边与原边框首尾重合、宽度一致；
 * - 肩部（连线偏向一侧）沿该处边界切向起笔顺出、再收向尾尖；折叠侧略内收回到另一尾根，
 *   形成参考图那样「一边顺滑、一边折回」的气泡尾；
 * - 白底填充同时沿边界向内覆盖 border/2 + COVER_DEPTH，把原边框横跨尾根的一段完全盖住。
 */
export function bubbleTailGeo({
  w,
  h,
  border,
  radius,
  leader,
}: BubbleTailOptions): BubbleTailGeo | null {
  const dx = leader.x2 - leader.x1
  const dy = leader.y2 - leader.y1
  const len = Math.hypot(dx, dy)
  if (len <= 0.5) return null
  const ux = dx / len
  const uy = dy / len

  // 接入边：leader 起点落在气泡外框哪条边上；角点或异常落点时按连线方向取主导轴
  const eps = Math.max(0.75, border)
  let nx = 0
  let ny = 0
  const left = Math.abs(leader.x1) <= eps
  const right = Math.abs(leader.x1 - w) <= eps
  const top = Math.abs(leader.y1) <= eps
  const bottom = Math.abs(leader.y1 - h) <= eps
  if (left !== right) nx = left ? -1 : 1
  else if (top !== bottom) ny = top ? -1 : 1
  else if (Math.abs(ux) >= Math.abs(uy)) nx = ux >= 0 ? 1 : -1
  else ny = uy >= 0 ? 1 : -1

  // 接入边切向（外法线顺时针转 90°）；s 为连线在切向上的偏向，决定顺滑肩部在哪一侧
  const tx = -ny
  const ty = nx
  const s = ux * tx + uy * ty < -1e-4 ? -1 : 1

  const half = border / 2
  const boundary = createBoundary(w, h, half, radius)
  // 接入点在描边中线上的落点（等于接入点沿法线内移半描边）
  const cx = leader.x1 - nx * half
  const cy = leader.y1 - ny * half
  const s0 = boundary.paramOnSide(nx, ny, cx, cy)

  // 尾根两点：沿描边中线边界各退 TAIL_BASE_HALF 弧长（A 为顺滑肩部一侧，B 为折叠一侧）
  const a = TAIL_BASE_HALF
  const A = boundary.at(s0 + s * a)
  const B = boundary.at(s0 - s * a)

  // 尾尖：沿连线方向伸出，且不盖到点位端点；描边仍对齐中线
  const l = Math.min(TAIL_LENGTH, Math.max(TAIL_MIN_LENGTH, len - TAIL_TIP_GAP))
  const tipX = leader.x1 + ux * l - nx * half
  const tipY = leader.y1 + uy * l - ny * half

  // 肩部曲线：从 A 沿该处边界切向顺出，再收向尾尖（与外框轮廓平滑衔接）
  const c1x = A.x + A.tx * s * a * 0.9
  const c1y = A.y + A.ty * s * a * 0.9
  const c2x = tipX - ux * l * 0.35
  const c2y = tipY - uy * l * 0.35
  // 折叠侧曲线：从尾尖回到 B，略向内收成气泡尾的折角
  const qx = B.x + (tipX - B.x) * 0.34 + tx * s * a * 0.22
  const qy = B.y + (tipY - B.y) * 0.34 + ty * s * a * 0.22

  const lead = `C ${xy(c1x, c1y)} ${xy(c2x, c2y)} ${xy(tipX, tipY)}`
  const trail = `Q ${xy(qx, qy)} ${xy(B.x, B.y)}`

  // 白底填充：外角点 A0 → 尾根 A → 尾形 → 尾根 B → 沿边界内缩覆盖段（B 到 A）→ 闭合
  const a0x = A.x + A.nx * half
  const a0y = A.y + A.ny * half
  const inset = half + COVER_DEPTH
  let cover = ''
  for (let i = 0; i <= ARC_SAMPLES; i++) {
    const k = i / ARC_SAMPLES
    const p = boundary.at(s0 + s * (a - 2 * a * k))
    cover += ` L ${xy(p.x - p.nx * inset, p.y - p.ny * inset)}`
  }

  const fill = `M ${xy(a0x, a0y)} L ${xy(A.x, A.y)} ${lead} ${trail}${cover} Z`
  const stroke = `M ${xy(A.x, A.y)} ${lead} ${trail}`

  return {
    fill,
    stroke,
    tip: { x: leader.x1 + ux * l, y: leader.y1 + uy * l },
    length: l,
  }
}
