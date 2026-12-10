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

/**
 * 两端各内缩 amount（与坐标同单位）后的折线。
 *
 * 描边改成平头（butt）后，色块不会再超过坐标点；再各收半个笔宽，
 * 色块正好停在路口中心线以内——路口的十字不会多出一截「红棍」，
 * 占道路段看上去才是这条路本身，而不是压在路上的细线。
 */
export function trimEnds(
  points: [number, number][],
  amount: number,
): [number, number][] {
  if (amount <= 0 || points.length < 2) return points
  const total = polylineLength(points)
  // 太短的碎段（不足两个笔宽）直接退化为中点，避免画出一个点或反向的线
  if (total <= amount * 2 + 0.5) {
    const mid = pointAlong(points, 0.5)
    return [mid, mid]
  }
  return sliceByMeters(points, total, amount, total - amount)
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
