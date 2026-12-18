/**
 * 气泡与连线交汇处的「平滑尾角」外轮廓几何（页面 SiteMapView 与 PDF paintPinCallout 共用）。
 *
 * 气泡外框与引线不再是两段拼接的描边，而是同一条闭合轮廓：
 * 圆角矩形边框在引线接入点附近顺滑地鼓起一小段尾角，再自然收回边框，
 * 尾根两侧与边框切线连续、没有任何折角或断口；整条轮廓只有一份蓝色描边，
 * 尾角内部保持白底，不再做主题色外晕、强调线等颜色渲染。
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
  /** 完整气泡外轮廓（圆角矩形 + 平滑尾角）的闭合路径，用于白底填充与统一描边 */
  outline: string
  /** 连线在尾尖处的位置 */
  tip: { x: number; y: number }
  /** 气泡外边界接入点到尾尖的沿连线距离 */
  length: number
}

/** 尾根半宽 / 尾长上限 / 最小尾长 / 尾尖距点位端点的余量（CSS 像素） */
const TAIL_BASE_HALF = 6.8
const TAIL_LENGTH = 8.4
const TAIL_MIN_LENGTH = 2.4
const TAIL_TIP_GAP = 1
/** 尾根处与边框相切的水平控制柄比例 */
const ROOT_TANGENT = 0.9
/** 尾尖控制柄比例（两侧对称，形成顺滑收尖） */
const TIP_TANGENT = 0.45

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

  /** 顺时针走过的圆角区间（用于把边界拆成精确的直线 / 圆弧 SVG 命令） */
  const arcRanges: [number, number][] = [
    [sTR, sRight],
    [sBR, sBottom],
    [sBL, sLeft],
    [sTL, total],
  ]
  /** 所有直线与圆角的分界弧长参数 */
  const breaks = [0, sTR, sRight, sBR, sBottom, sBL, sLeft, sTL, total]

  return { at, paramOnSide, total, rc, breaks, arcRanges }
}

/**
 * 沿边界顺时针从 from 走到 to（to 在 from 之前或需绕回时自动走一整圈），
 * 输出精确的直线 / 圆弧 SVG 路径命令；起点由调用方用 M 或前一段路径给出。
 */
function boundaryPathClockwise(
  boundary: ReturnType<typeof createBoundary>,
  from: number,
  to: number,
): string {
  const { at, total, rc, breaks, arcRanges } = boundary
  if (total <= 0) return ''
  const norm = (v: number) => ((v % total) + total) % total
  const start = norm(from)
  const end = norm(to)
  let remaining = (end - start + total) % total
  if (remaining < 1e-6) remaining = total
  const stop = start + remaining

  // 把区间内所有「直线 / 圆角分界点」映射到 start..stop 的展开坐标上
  const cuts: number[] = [start]
  for (let k = 0; k <= 1; k += 1) {
    for (const b of breaks) {
      const pos = b + k * total
      if (pos > start + 1e-5 && pos < stop - 1e-5) cuts.push(pos)
    }
  }
  cuts.push(stop)
  cuts.sort((a, b) => a - b)
  const unique: number[] = []
  for (const c of cuts) {
    if (!unique.length || c - unique[unique.length - 1] > 1e-5) unique.push(c)
  }

  const isArc = (mid: number): boolean => {
    if (rc <= 1e-4) return false
    const m = norm(mid)
    return arcRanges.some(([a, b]) => m >= a - 1e-5 && m <= b + 1e-5)
  }

  const out: string[] = []
  for (let i = 0; i < unique.length - 1; i += 1) {
    const a = unique[i]
    const b = unique[i + 1]
    const p = at(b)
    if (isArc(((a + b) / 2) % total)) {
      out.push(`A ${round2(rc)} ${round2(rc)} 0 0 1 ${xy(p.x, p.y)}`)
    } else {
      out.push(`L ${xy(p.x, p.y)}`)
    }
  }
  return out.join(' ')
}

/**
 * 计算「圆角矩形 + 平滑尾角」的完整闭合轮廓。
 *
 * 轮廓构造：
 * - 接入边取 leader 起点所在的气泡外框边，外法线 n 与顺/逆时针切向均为轴对齐；
 * - 尾根在接入点两侧各取一段弧长（落在直边就沿直边、靠近圆角自然顺着圆角），
 *   两个尾根处的曲线都以边框切向起笔 / 收笔，因此与气泡外框严格切线连续，没有折角；
 * - 两侧尾根经三次曲线顺滑收向尾尖，尾尖沿连线方向指向点位，长度不压到点位符号；
 * - 整个轮廓只有一条闭合路径：从一侧尾根沿尾角到另一侧尾根，再顺时针沿外框绕回闭合。
 *   页面与 PDF 都只画这一条路径（白底 + 统一蓝色描边），尾根处不再叠加任何覆盖层或高亮。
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

  const half = border / 2
  const boundary = createBoundary(w, h, half, radius)
  // 接入点在描边中线上的落点（等于接入点沿法线内移半描边）
  const cx = leader.x1 - nx * half
  const cy = leader.y1 - ny * half
  const s0 = boundary.paramOnSide(nx, ny, cx, cy)

  // 尾尖：沿连线方向伸出，且不盖到点位端点；描边仍对齐中线
  const l = Math.min(TAIL_LENGTH, Math.max(TAIL_MIN_LENGTH, len - TAIL_TIP_GAP))
  const tipX = leader.x1 + ux * l - nx * half
  const tipY = leader.y1 + uy * l - ny * half

  // 尾根半宽随尾长收放：短连线时尾角也相应变窄，避免压成过宽的扁平鼓包
  const gapHalf = Math.min(TAIL_BASE_HALF, l * 0.95 + 0.35)
  // p1 / p2 是顺时针参数上接入点两侧的尾根，p1 在前、p2 在后
  const p1 = boundary.at(s0 - gapHalf)
  const p2 = boundary.at(s0 + gapHalf)

  // 两侧尾根以边框顺时针切向起笔 / 收笔，保证与气泡外框切线连续
  const kRoot = gapHalf * ROOT_TANGENT
  const c1x = p1.x + p1.tx * kRoot
  const c1y = p1.y + p1.ty * kRoot
  const c2x = tipX - ux * l * TIP_TANGENT
  const c2y = tipY - uy * l * TIP_TANGENT
  const c3x = tipX - ux * l * TIP_TANGENT
  const c3y = tipY - uy * l * TIP_TANGENT
  const c4x = p2.x - p2.tx * kRoot
  const c4y = p2.y - p2.ty * kRoot

  const side1 = `C ${xy(c1x, c1y)} ${xy(c2x, c2y)} ${xy(tipX, tipY)}`
  const side2 = `C ${xy(c3x, c3y)} ${xy(c4x, c4y)} ${xy(p2.x, p2.y)}`
  // 外框顺时针从 p2 绕过整圈回到 p1（跳过被尾角替代的那一小段）
  const rest = boundaryPathClockwise(boundary, s0 + gapHalf, s0 - gapHalf)
  const outline = `M ${xy(p1.x, p1.y)} ${side1} ${side2}${rest ? ` ${rest}` : ''} Z`

  return {
    outline,
    tip: { x: leader.x1 + ux * l, y: leader.y1 + uy * l },
    length: l,
  }
}
