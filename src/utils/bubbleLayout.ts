/**
 * 地图气泡统一排版。
 *
 * 页面（站点地图组件）与 PDF 导出共用这一套定位策略，差别只在坐标系与避让半径：
 * - 页面：屏幕像素，边界是地图可视区（气泡不能被视口裁掉）；
 * - PDF：纸张像素，边界是纸张（气泡允许越出地图图幅，但不许越过纸边）。
 *
 * 三个场景共用的规则：
 * 1. 优先落在垂直于路段走向的一侧（横向路走上/下、纵向路走左/右），不压路面；
 *    主方向排不下时才试另一轴，并附加代价。
 * 2. 沿路方向错开、再逐级向外让；**气泡到自己点位的距离是主代价**——
 *    宁可压住一点底图注记，也不许为了让开注记而飘到离自己点位很远的地方，
 *    那样读者就认不出这个气泡是谁的。
 * 3. 硬约束：不压任何点位圆点、不与已放置气泡重叠、不出给定边界。
 *    全部候选都不满足时，按「压点位 > 压气泡 > 出界」的优先级挑代价最小的一处，
 *    并收边到边界内，保证不会出现被裁掉一角的气泡。
 * 4. 输出连线端点：气泡边缘最近处 → 点位圆点外缘，气泡挪远后仍能看出对应关系。
 */

export type BubbleSide = 'above' | 'below' | 'left' | 'right'

export interface BubbleDot {
  id: string
  x: number
  y: number
  /** 避让半径（已含视觉留白）：矩形离圆心的距离小于它就算压住 */
  r: number
  /** 图上图例符号的实际半径（不含避让留白）：连线收止在符号外缘，不传沿用 r */
  tipR?: number
}

export interface BubbleRect {
  x: number
  y: number
  w: number
  h: number
}

export interface BubbleBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export interface BubbleSpec {
  id: string
  /** 锚点：点位坐标 */
  x: number
  y: number
  w: number
  h: number
  /** 路段在该点的走向（单位向量）；缺省按横向路处理 */
  tangent?: [number, number]
}

export interface BubbleLeader {
  x1: number
  y1: number
  x2: number
  y2: number
}

export interface BubblePlacement extends BubbleRect {
  id: string
  side: BubbleSide
  anchorX: number
  anchorY: number
  leader: BubbleLeader
  /** 沿路偏移 + 向外让出的距离，越小越贴近点位 */
  offset: number
  /** 是否满足全部硬约束（不压点位、不压气泡、不出界） */
  clean: boolean
}

export interface BubbleLayoutOptions {
  /** 气泡与边界的最小间距 */
  inset?: number
  /** 气泡与点位圆点之间的间距（不含圆点半径） */
  gap?: number
  /** 连线在气泡边缘的内缩 */
  leaderInset?: number
  /** 软障碍（路名 / 建筑名等）：压住会扣分，但不禁止 */
  obstacles?: BubbleRect[]
}

const SIDES: BubbleSide[] = ['above', 'below', 'left', 'right']

function overlapArea(a: BubbleRect, b: BubbleRect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

function overlaps(a: BubbleRect, b: BubbleRect, pad: number): boolean {
  return (
    a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad
  )
}

/** 矩形是否压住某个点位圆点 */
function hitsDot(box: BubbleRect, dot: BubbleDot): boolean {
  const cx = Math.min(Math.max(dot.x, box.x), box.x + box.w)
  const cy = Math.min(Math.max(dot.y, box.y), box.y + box.h)
  return Math.hypot(dot.x - cx, dot.y - cy) < dot.r
}

/** 线段是否穿过矩形（Liang–Barsky 裁剪），用于判断引线有没有跨过别的气泡 */
function segmentHitsRect(x1: number, y1: number, x2: number, y2: number, box: BubbleRect): boolean {
  let t0 = 0
  let t1 = 1
  const dx = x2 - x1
  const dy = y2 - y1
  const checks: [number, number][] = [
    [-dx, x1 - box.x],
    [dx, box.x + box.w - x1],
    [-dy, y1 - box.y],
    [dy, box.y + box.h - y1],
  ]
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false
      continue
    }
    const r = q / p
    if (p < 0) {
      if (r > t1) return false
      if (r > t0) t0 = r
    } else {
      if (r < t0) return false
      if (r < t1) t1 = r
    }
  }
  return t0 <= t1
}

/**
 * 气泡与点位的连线端点：气泡一侧取朝向点位的那条边，
 * 点位一侧紧贴图上图例符号外缘（tipR 是符号实际半径，+1 为圆头线帽的小间隙），
 * 线不会穿过符号本身，也不会停在离符号很远的地方。
 */
export function leaderOf(
  box: BubbleRect,
  dot: { x: number; y: number; r: number; tipR?: number },
  inset = 6,
): BubbleLeader {
  const padX = Math.min(inset, box.w / 2)
  const padY = Math.min(inset, box.h / 2)
  const insideY = dot.y >= box.y && dot.y <= box.y + box.h
  let x1: number
  let y1: number
  if (insideY) {
    x1 = dot.x < box.x ? box.x : box.x + box.w
    y1 = Math.min(Math.max(dot.y, box.y + padY), box.y + box.h - padY)
  } else {
    x1 = Math.min(Math.max(dot.x, box.x + padX), box.x + box.w - padX)
    y1 = dot.y < box.y ? box.y : box.y + box.h
  }
  const dx = dot.x - x1
  const dy = dot.y - y1
  const len = Math.hypot(dx, dy) || 1
  const tip = dot.tipR ?? dot.r
  return {
    x1,
    y1,
    x2: dot.x - (dx / len) * (tip + 1),
    y2: dot.y - (dy / len) * (tip + 1),
  }
}

/**
 * 排版入口。按 specs 顺序逐个占位（先排的优先挑位置），
 * 已放置的气泡与全部点位都会成为后续气泡的障碍。
 */
export function layoutBubbles(
  specs: BubbleSpec[],
  dots: BubbleDot[],
  bounds: BubbleBounds,
  options: BubbleLayoutOptions = {},
): BubblePlacement[] {
  const inset = options.inset ?? 4
  const gap = options.gap ?? 8
  const leaderInset = options.leaderInset ?? 6
  const obstacles = options.obstacles ?? []

  const left = bounds.minX + inset
  const top = bounds.minY + inset
  const right = Math.max(left + 1, bounds.maxX - inset)
  const bottom = Math.max(top + 1, bounds.maxY - inset)

  const placed: BubblePlacement[] = []
  const clampX = (x: number, w: number): number => Math.min(Math.max(x, left), Math.max(left, right - w))
  const clampY = (y: number, h: number): number => Math.min(Math.max(y, top), Math.max(top, bottom - h))

  for (const spec of specs) {
    const dot = dots.find((item) => item.id === spec.id) ?? { id: spec.id, x: spec.x, y: spec.y, r: 0 }
    const ax = dot.x
    const ay = dot.y
    // 点位已经移出可视区：不再给它挤一个贴边的气泡，否则多个出界点位会在边缘叠成一堆
    const outside = 16
    if (ax < bounds.minX - outside || ax > bounds.maxX + outside) continue
    if (ay < bounds.minY - outside || ay > bounds.maxY + outside) continue
    const w = spec.w
    const h = spec.h
    const near = gap + dot.r
    const horizontal = !spec.tangent || Math.abs(spec.tangent[0]) >= Math.abs(spec.tangent[1])
    // 主方向：横向路走上下、纵向路走左右；另一轴只在主方向排不下时启用
    const preferred: BubbleSide[] = horizontal ? ['above', 'below'] : ['left', 'right']
    const sides = [...preferred, ...SIDES.filter((side) => !preferred.includes(side))]

    const sideUse = (side: BubbleSide): number => placed.filter((item) => item.side === side).length
    const spot = (side: BubbleSide, shift: number, out: number): { x: number; y: number } => {
      const g = near + out
      if (side === 'above') return { x: ax - w / 2 + shift, y: ay - g - h }
      if (side === 'below') return { x: ax - w / 2 + shift, y: ay + g }
      if (side === 'left') return { x: ax - g - w, y: ay - h / 2 + shift }
      return { x: ax + g, y: ay - h / 2 + shift }
    }

    /** 候选位置：先就地放，再沿路一档档错开，最后才一档档往外让 */
    const outs = [0, 16, 32, 48, 72, 96, 128]
    const candidates: { box: BubbleRect; cost: number }[] = []
    for (const side of sides) {
      const verticalSide = side === 'above' || side === 'below'
      const step = verticalSide ? w / 2 + 10 : h / 2 + 8
      const span = verticalSide ? right - left : bottom - top
      const limit = Math.max(step * 2, span * 0.45)
      const shifts: number[] = [0]
      for (let i = 1; i * step <= limit; i += 1) shifts.push(i * step, -i * step)
      // 半步档：气泡能贴着自己点位的侧边落位，不必被整格错开半条街
      for (let i = 1; i * step - step / 2 <= limit; i += 1) shifts.push(i * step - step / 2, -(i * step - step / 2))
      for (const out of outs) {
        for (const shift of shifts) {
          const raw = spot(side, shift, out)
          const pos = { x: clampX(raw.x, w), y: clampY(raw.y, h) }
          const box = { x: pos.x, y: pos.y, w, h }
          const moved = Math.abs(pos.x - raw.x) + Math.abs(pos.y - raw.y)
          const cover = obstacles.reduce((sum, item) => sum + overlapArea(box, item), 0)
          // 到自己的点位的净距离：气泡「认得出是谁的」比什么都重要，
          // 它是主代价，压住底图注记之类的软代价只作微调
          const clearX = Math.min(Math.max(ax, box.x), box.x + w)
          const clearY = Math.min(Math.max(ay, box.y), box.y + h)
          const clear = Math.hypot(ax - clearX, ay - clearY)
          // 引线也要干净：跨过别的气泡或别的点位，读起来就会认错对应关系
          const leader = leaderOf(box, dot, leaderInset)
          const crossed = placed.filter((other) =>
            segmentHitsRect(leader.x1, leader.y1, leader.x2, leader.y2, other),
          ).length
          const crossDots = dots.filter(
            (other) =>
              other.id !== dot.id &&
              segmentHitsRect(leader.x1, leader.y1, leader.x2, leader.y2, {
                x: other.x - other.r,
                y: other.y - other.r,
                w: other.r * 2,
                h: other.r * 2,
              }),
          ).length
          const cost =
            clear * 1.4 +
            Math.abs(shift) * 0.5 +
            out * 0.3 +
            sideUse(side) * 36 +
            (cover / (w * h)) * 50 +
            moved * 1.5 +
            crossed * 45 +
            crossDots * 30 +
            (preferred.includes(side) ? 0 : 40)
          candidates.push({ box, cost })
        }
      }
    }

    let chosen: BubbleRect | null = null
    let clean = false
    let bestCost = Number.POSITIVE_INFINITY
    for (const item of candidates) {
      if (hitsDot(item.box, dot) || dots.some((other) => other.id !== dot.id && hitsDot(item.box, other))) continue
      if (placed.some((other) => overlaps(item.box, other, 4))) continue
      if (item.cost < bestCost) {
        bestCost = item.cost
        chosen = item.box
        clean = true
      }
    }
    if (!chosen) {
      // 实在排不下：按「压点位 > 压气泡 > 出界」扣分，挑损失最小的位置
      let bestScore = Number.POSITIVE_INFINITY
      for (const item of candidates) {
        const dotHits = dots.filter((other) => hitsDot(item.box, other)).length
        const area = placed.reduce((sum, other) => sum + overlapArea(item.box, other), 0)
        const overflow =
          Math.max(0, left - item.box.x) +
          Math.max(0, top - item.box.y) +
          Math.max(0, item.box.x + w - right) +
          Math.max(0, item.box.y + h - bottom)
        const score = dotHits * 1e6 + area * 40 + overflow * 1e4 + item.cost
        if (score < bestScore) {
          bestScore = score
          chosen = item.box
        }
      }
    }
    const box = chosen ?? { x: clampX(ax - w / 2, w), y: clampY(ay - near - h, h), w, h }
    const cx = box.x + w / 2
    const cy = box.y + h / 2
    const side: BubbleSide =
      Math.abs(cy - ay) / h >= Math.abs(cx - ax) / w ? (cy < ay ? 'above' : 'below') : cx < ax ? 'left' : 'right'
    placed.push({
      id: spec.id,
      x: box.x,
      y: box.y,
      w,
      h,
      side,
      anchorX: ax,
      anchorY: ay,
      leader: leaderOf(box, dot, leaderInset),
      offset: Math.abs(cx - ax) + Math.abs(cy - ay),
      clean,
    })
  }
  return placed
}
