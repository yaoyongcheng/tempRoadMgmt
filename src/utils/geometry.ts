/** 按里程比例在当前几何上取点。坐标只在渲染时计算，不写入占道记录。 */
export function pointAlong(points: [number, number][], t: number): [number, number] {
  if (points.length === 0) return [0, 0]
  if (points.length === 1 || t <= 0) return points[0]
  if (t >= 1) return points[points.length - 1]
  const lengths: number[] = []
  let total = 0
  for (let i = 1; i < points.length; i += 1) {
    const len = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
    lengths.push(len)
    total += len
  }
  if (total === 0) return points[0]
  let remain = t * total
  for (let i = 0; i < lengths.length; i += 1) {
    if (remain <= lengths[i]) {
      const k = lengths[i] === 0 ? 0 : remain / lengths[i]
      const a = points[i]
      const b = points[i + 1]
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]
    }
    remain -= lengths[i]
  }
  return points[points.length - 1]
}

/** 截取 [startM, endM] 里程对应的折线段 */
export function sliceByMeters(
  points: [number, number][],
  lengthM: number,
  startM: number,
  endM: number,
): [number, number][] {
  if (points.length === 0) return []
  if (points.length === 1 || lengthM <= 0) return points.slice()
  const a = Math.min(1, Math.max(0, startM / lengthM))
  const b = Math.min(1, Math.max(0, endM / lengthM))
  if (b <= a) return [pointAlong(points, a)]
  const lengths: number[] = []
  let total = 0
  for (let i = 1; i < points.length; i += 1) {
    const len = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
    lengths.push(len)
    total += len
  }
  const out: [number, number][] = [pointAlong(points, a)]
  let walked = 0
  for (let i = 0; i < lengths.length; i += 1) {
    walked += lengths[i]
    const t = total === 0 ? 0 : walked / total
    if (t > a + 1e-6 && t < b - 1e-6) out.push(points[i + 1])
  }
  out.push(pointAlong(points, b))
  return out
}

export function polylineMid(points: [number, number][]): [number, number] {
  return pointAlong(points, 0.5)
}

/** 折线总长（与坐标同单位） */
export function polylineLength(points: [number, number][]): number {
  let total = 0
  for (let i = 1; i < points.length; i += 1) {
    total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
  }
  return total
}

/** 路网中的一条道路折线：用于判断高亮色段的端点是否落在路口/接驳点上 */
export interface RoadNetworkLine {
  id?: string
  points: [number, number][]
  /** 路带宽度（与坐标同单位）：路口判定按两路半宽之和，路带相交/相接都算接入 */
  band?: number
}

/** 端点收口的路网上下文：判断接驳时排除当前正在绘制的路段自身 */
export interface RoadEndContext {
  selfId?: string
  network?: RoadNetworkLine[]
}

/**
 * 两端各内缩 amount（与坐标同单位）后的折线。
 *
 * 描边改成平头（butt）后，色块不会再超过坐标点；孤立端点各收半个笔宽，
 * 色块收在路带以内。
 *
 * 传入全量路网时，与其它道路相接/相交的端点（路口中心、T 型接驳、相邻路段接缝）
 * 改为沿端段向外延伸半个笔宽（正好盖住底图圆头路带在路口处的绿色圆角/半圆）：
 * 相邻路段的高亮色在交叉位置拼合，不会露出底图绿色块，绿色归属于相接路段本身。
 * 另一侧孤立的端点仍按原逻辑内缩半个笔宽。
 */
export function trimEnds(
  points: [number, number][],
  amount: number,
  context?: RoadEndContext,
): [number, number][] {
  if (amount <= 0 || points.length < 2) return points
  let startJoint = false
  let endJoint = false
  if (context?.network?.length) {
    startJoint = joinsOtherRoad(points[0], context, amount)
    endJoint = joinsOtherRoad(points[points.length - 1], context, amount)
  }
  if (!startJoint && !endJoint) {
    const total = polylineLength(points)
    // 太短的碎段（不足两个笔宽）直接退化为中点，避免画出一个点或反向的线
    if (total <= amount * 2 + 0.5) {
      const mid = pointAlong(points, 0.5)
      return [mid, mid]
    }
    return sliceByMeters(points, total, amount, total - amount)
  }
  // 路口端点：底图绿带是圆头（round cap）且带圆角拼接，色块沿端段外延半个笔宽
  // 才能把它盖住；延伸量正好等于路带半宽，不会越过交叉道路的远侧边线。
  const line: [number, number][] = points.map((point) => [point[0], point[1]])
  if (endJoint) {
    line.push(extendPoint(points[points.length - 1], points[points.length - 2], amount))
  }
  if (startJoint) {
    line.unshift(extendPoint(points[0], points[1], amount))
  }
  if (startJoint && endJoint) return line
  const total = polylineLength(line)
  const trimStart = startJoint ? 0 : amount
  const trimEnd = endJoint ? 0 : amount
  if (total <= trimStart + trimEnd + 0.5) {
    const mid = pointAlong(line, 0.5)
    return [mid, mid]
  }
  return sliceByMeters(line, total, trimStart, total - trimEnd)
}

/** 自 anchor 沿「远离 toward」方向外延 distance */
function extendPoint(
  anchor: [number, number],
  toward: [number, number],
  distance: number,
): [number, number] {
  const dx = anchor[0] - toward[0]
  const dy = anchor[1] - toward[1]
  const len = Math.hypot(dx, dy)
  if (len < 1e-9) return [anchor[0], anchor[1]]
  return [anchor[0] + (dx / len) * distance, anchor[1] + (dy / len) * distance]
}

/**
 * 端点是否与路网中其它道路相接/相交：
 * 对方知道路带宽度时按两路半宽之和（再留一点坐标舍入余量）判断——
 * 即使色段端点停在路口外一小段（例如自定义范围从路口后 10m 起），
 * 只要在交叉路带范围内，仍按路口端点外延拼合，不露出中间的绿色；
 * 对方未传带宽时退回原来的固定阈值。
 */
function joinsOtherRoad(
  point: [number, number],
  context: RoadEndContext,
  ownHalf: number,
): boolean {
  for (const line of context.network ?? []) {
    if (context.selfId && line.id === context.selfId) continue
    if (line.points.length < 2) continue
    const otherHalf = line.band && line.band > 0 ? line.band / 2 : null
    const threshold =
      otherHalf != null ? ownHalf + otherHalf + 0.45 : Math.max(ownHalf, 0.6) + 0.8
    if (distanceToPolyline(point, line.points) <= threshold) return true
  }
  return false
}

export function distanceToPolyline(p: [number, number], points: [number, number][]): number {
  let best = Number.POSITIVE_INFINITY
  for (let i = 1; i < points.length; i += 1) {
    best = Math.min(best, distanceToSegment(p, points[i - 1], points[i]))
  }
  return best
}

/**
 * 把点投影到折线上，返回它在这条路上的里程比例（0~1）。
 * 用于拖动车辆点位：取最近的一段，再按投影位置累计里程。
 */
export function ratioAtPoint(p: [number, number], points: [number, number][]): number {
  if (points.length < 2) return 0
  let total = 0
  const lengths: number[] = []
  for (let i = 1; i < points.length; i += 1) {
    const len = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
    lengths.push(len)
    total += len
  }
  if (total === 0) return 0
  let best = { dist: Number.POSITIVE_INFINITY, along: 0 }
  let walked = 0
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]
    const b = points[i]
    const abx = b[0] - a[0]
    const aby = b[1] - a[1]
    const len2 = abx * abx + aby * aby
    const k = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / len2))
    const px = a[0] + abx * k
    const py = a[1] + aby * k
    const dist = Math.hypot(p[0] - px, p[1] - py)
    if (dist < best.dist) best = { dist, along: walked + lengths[i - 1] * k }
    walked += lengths[i - 1]
  }
  return Math.min(1, Math.max(0, best.along / total))
}

function distanceToSegment(p: [number, number], a: [number, number], b: [number, number]): number {
  const abx = b[0] - a[0]
  const aby = b[1] - a[1]
  const len2 = abx * abx + aby * aby
  if (len2 === 0) return Math.hypot(p[0] - a[0], p[1] - a[1])
  const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / len2))
  return Math.hypot(p[0] - (a[0] + abx * t), p[1] - (a[1] + aby * t))
}
