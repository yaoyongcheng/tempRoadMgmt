/**
 * 地图气泡统一排版。
 *
 * 页面（站点地图组件）与 PDF 导出共用这一套定位策略，差别只在坐标系与避让半径：
 * - 页面：屏幕像素，优先排在地图可视区内；确实排不下时（窄屏 / 超密点位）允许
 *   落到 fallbackBounds（整屏），由调用方决定如何展示地图外的气泡；
 * - PDF：纸张像素，边界是纸张可用区（气泡允许越出地图图幅，但不许越过纸边）。
 *
 * 硬约束（优先级从高到低）：
 * 1. 不压任何点位圆点/图例符号（含自己的点位）；
 * 2. 不与任何已落位气泡重叠（保留 spacing 间隙）；
 * 3. 不出给定边界（主边界排不下且给了 fallbackBounds 时才向外扩）。
 *
 * 软目标：
 * - 气泡尽量贴近自己的点位（到点位边缘的距离为主代价）；
 * - 优先落在垂直于路段走向的一侧（横向路走上/下、纵向路走左/右）；
 * - 尽量避开底图注记等软障碍；
 * - 同一侧不要堆得太满。
 *
 * 实现：先按气泡尺寸在边界内生成「不压点位」的候选位置网格，再按到各自点位的
 * 距离（含方向/障碍代价）做桶排序；随后多轮不同顺序的贪心占位，每轮取最近的
 * 可用候选，最后取失败最少、总代价最小的一轮。相比逐气泡暴力扫全图，速度提升
 * 一个数量级，并且多轮重排能解决「先排的抢走关键空位、后排的没处放」的问题。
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
  /**
   * 上一次排版的左上角（当前视图坐标）：缩放停手后的重排以它作软偏好，
   * 优先留在原方位、少挪动，平滑过渡到合法布局，避免气泡整块飞到另一个候选位。
   */
  prior?: [number, number]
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
  /**
   * 点位在排版主边界之外、气泡也允许落在屏幕外时的标记：
   * 地图平移时它随点位一起进入视野，不参与「气泡溢出地图」的兜底判断。
   */
  offscreen?: boolean
}

export interface BubbleLayoutOptions {
  /** 气泡与边界的最小间距 */
  inset?: number
  /** 气泡与点位圆点之间的间距（不含圆点半径） */
  gap?: number
  /** 连线在气泡边缘的内缩 */
  leaderInset?: number
  /** 气泡之间保留的最小间隙 */
  spacing?: number
  /** 软障碍（路名 / 建筑名等）：压住会扣分，但不禁止 */
  obstacles?: BubbleRect[]
  /** 硬避让区（复位 / 缩放按钮等页面控件）：候选位与它相交直接排除，气泡文字绝不被控件盖住 */
  avoid?: BubbleRect[]
  /** 主边界内排不下全部气泡时，允许扩展到的备用边界（仍保证不压点位、不重叠） */
  fallbackBounds?: BubbleBounds
  /**
   * 是否也给主边界之外的点位生成气泡（默认 false，PDF 只排视野内点位）。
   * 地图页面开启后，屏幕外 / 被抽屉遮挡的点位也有气泡并随地图平移进入视野，
   * 平移过程中不会出现「点位已在视野里但气泡还没排出来」。
   */
  includeOffscreen?: boolean
}

function overlapArea(a: BubbleRect, b: BubbleRect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

/** 矩形是否压住某个点位圆点 */
function hitsDot(box: BubbleRect, dot: BubbleDot): boolean {
  const cx = Math.min(Math.max(dot.x, box.x), box.x + box.w)
  const cy = Math.min(Math.max(dot.y, box.y), box.y + box.h)
  const dx = dot.x - cx
  const dy = dot.y - cy
  return dx * dx + dy * dy < dot.r * dot.r
}

/** 点到矩形边缘的距离（点在矩形内为 0；硬约束会先排除压住点位的情况） */
function edgeDistance(box: BubbleRect, x: number, y: number): number {
  const dx = Math.max(box.x - x, 0, x - (box.x + box.w))
  const dy = Math.max(box.y - y, 0, y - (box.y + box.h))
  return Math.hypot(dx, dy)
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

interface CandidateSet {
  /** 扁平存储的候选坐标 [x0,y0,x1,y1,...] */
  xy: Float32Array
  /** 按代价升序排列的候选下标 */
  order: Uint32Array
  /** 候选代价（越小越贴近点位） */
  cost: Float32Array
}

interface Solved {
  placements: BubblePlacement[]
  failed: number
  cost: number
}

function unionBounds(a: BubbleBounds, b: BubbleBounds): BubbleBounds {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  }
}

function sideOf(box: BubbleRect, ax: number, ay: number): BubbleSide {
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  if (Math.abs(cy - ay) / box.h >= Math.abs(cx - ax) / box.w) return cy < ay ? 'above' : 'below'
  return cx < ax ? 'left' : 'right'
}

/** 在给定边界内解一轮：返回每个 spec 的落位与失败数 */
function solve(
  specs: BubbleSpec[],
  dots: BubbleDot[],
  bounds: BubbleBounds,
  options: BubbleLayoutOptions,
  anchorBounds: BubbleBounds,
  primaryBounds: BubbleBounds,
): Solved {
  const inset = options.inset ?? 4
  const leaderInset = options.leaderInset ?? 6
  const spacing = options.spacing ?? 4
  const obstacles = options.obstacles ?? []
  const avoid = options.avoid ?? []
  // 点位按 id 建索引：候选筛选与落位阶段都按 id 取点位，避免每个气泡都线性扫一遍
  const dotById = new Map(dots.map((dot) => [dot.id, dot]))

  const left = bounds.minX + inset
  const top = bounds.minY + inset
  const right = Math.max(left + 1, bounds.maxX - inset)
  const bottom = Math.max(top + 1, bounds.maxY - inset)
  const pLeft = primaryBounds.minX
  const pTop = primaryBounds.minY
  const pRight = primaryBounds.maxX
  const pBottom = primaryBounds.maxY

  // 只给锚点还在主可视区附近的气泡排位：已经移出可视区的点位不硬塞贴边气泡
  const outside = 16
  const eligible: BubbleSpec[] = []
  for (const spec of specs) {
    const dot = dotById.get(spec.id)
    const ax = dot ? dot.x : spec.x
    const ay = dot ? dot.y : spec.y
    if (ax < anchorBounds.minX - outside || ax > anchorBounds.maxX + outside) continue
    if (ay < anchorBounds.minY - outside || ay > anchorBounds.maxY + outside) continue
    eligible.push(spec)
  }
  if (!eligible.length) return { placements: [], failed: 0, cost: 0 }

  const area = Math.max(0, right - left) * Math.max(0, bottom - top)
  // 大幅面（PDF 整页）用粗一点的网格，避免候选点数量爆炸；小地图用 4px 保证排得下
  const step = area > 600000 ? 8 : 4
  const dotHit = (x: number, y: number, w: number, h: number): boolean => {
    for (let i = 0; i < dots.length; i += 1) {
      const d = dots[i]
      if (d.x < x - d.r || d.x > x + w + d.r || d.y < y - d.r || d.y > y + h + d.r) continue
      const cx = Math.min(Math.max(d.x, x), x + w)
      const cy = Math.min(Math.max(d.y, y), y + h)
      const dx = d.x - cx
      const dy = d.y - cy
      if (dx * dx + dy * dy < d.r * d.r) return true
    }
    return false
  }

  const candCache = new Map<string, { xy: Float32Array; dotFree: boolean }>()
  const candidatesFor = (w: number, h: number, allowDotHit: boolean): { xy: Float32Array; dotFree: boolean } => {
    const key = `${w.toFixed(1)}x${h.toFixed(1)}|${allowDotHit ? 1 : 0}`
    const cached = candCache.get(key)
    if (cached) return cached
    const flat: number[] = []
    const maxX = right - w
    const maxY = bottom - h
    if (maxX >= left - 0.01 && maxY >= top - 0.01) {
      for (let y = top; y <= maxY + 0.01; y += step) {
        for (let x = left; x <= maxX + 0.01; x += step) {
          let blocked = false
          for (let i = 0; i < avoid.length; i += 1) {
            const a = avoid[i]
            if (x < a.x + a.w && a.x < x + w && y < a.y + a.h && a.y < y + h) {
              blocked = true
              break
            }
          }
          if (blocked) continue
          if (!allowDotHit && dotHit(x, y, w, h)) continue
          flat.push(x, y)
        }
      }
    }
    const result = { xy: Float32Array.from(flat), dotFree: !allowDotHit }
    candCache.set(key, result)
    return result
  }

  const n = eligible.length
  const sets: CandidateSet[] = []
  for (let i = 0; i < n; i += 1) {
    const spec = eligible[i]
    const dot = dotById.get(spec.id) ?? { id: spec.id, x: spec.x, y: spec.y, r: 0 }
    const w = spec.w
    const h = spec.h
    let cands = candidatesFor(w, h, false)
    if (!cands.xy.length) cands = candidatesFor(w, h, true)
    const m = cands.xy.length / 2
    const costs = new Float32Array(m)
    const horizontal = !spec.tangent || Math.abs(spec.tangent[0]) >= Math.abs(spec.tangent[1])
    const preferred: BubbleSide[] = horizontal ? ['above', 'below'] : ['left', 'right']
    const maxScore = 2000
    const bucket = 8
    const nb = Math.ceil(maxScore / bucket) + 2
    const counts = new Uint16Array(nb)
    for (let j = 0; j < m; j += 1) {
      const x = cands.xy[j * 2]
      const y = cands.xy[j * 2 + 1]
      const box = { x, y, w, h }
      let score = edgeDistance(box, dot.x, dot.y)
      const side = sideOf(box, dot.x, dot.y)
      if (!preferred.includes(side)) score += 10
      if (obstacles.length) {
        let cover = 0
        for (let k = 0; k < obstacles.length; k += 1) cover += overlapArea(box, obstacles[k])
        score += (cover / Math.max(1, w * h)) * 35
      }
      // 重排时优先留在上一次位置：只有被点位 / 其它气泡挡住时才就近平移，避免整块跳位
      if (spec.prior) {
        const priorDist = Math.hypot(x - spec.prior[0], y - spec.prior[1])
        score += Math.min(priorDist, 200) * 0.5
      }
      if (!cands.dotFree && hitsDot(box, dot)) score += 400
      // 主边界之外的候选加明显代价：只有主边界内确实排不下时才用
      if (x < pLeft || y < pTop || x + w > pRight || y + h > pBottom) {
        const overflow =
          Math.max(0, pLeft - x) +
          Math.max(0, pTop - y) +
          Math.max(0, x + w - pRight) +
          Math.max(0, y + h - pBottom)
        score += 600 + overflow * 2
      }
      costs[j] = score
      counts[Math.min(nb - 1, Math.floor(score / bucket))] += 1
    }
    const starts = new Uint32Array(nb)
    let acc = 0
    for (let b = 0; b < nb; b += 1) {
      starts[b] = acc
      acc += counts[b]
    }
    const pos = starts.slice()
    const order = new Uint32Array(m)
    for (let j = 0; j < m; j += 1) {
      const b = Math.min(nb - 1, Math.floor(costs[j] / bucket))
      order[pos[b]] = j
      pos[b] += 1
    }
    sets.push({ xy: cands.xy, order, cost: costs })
  }

  const CELL = 64
  const gridKey = (gx: number, gy: number): number => (gx + 1024) * 8192 + (gy + 1024)
  const run = (
    order: number[],
  ): { boxes: (BubbleRect | null)[]; failed: number; cost: number } => {
    const boxes: (BubbleRect | null)[] = new Array(n).fill(null)
    const grid = new Map<number, number[]>()
    let failed = 0
    let total = 0
    const clash = (x: number, y: number, w: number, h: number, ignore = -1): boolean => {
      const x0 = Math.floor((x - spacing) / CELL)
      const x1 = Math.floor((x + w + spacing) / CELL)
      const y0 = Math.floor((y - spacing) / CELL)
      const y1 = Math.floor((y + h + spacing) / CELL)
      for (let gy = y0; gy <= y1; gy += 1) {
        for (let gx = x0; gx <= x1; gx += 1) {
          const cell = grid.get(gridKey(gx, gy))
          if (!cell) continue
          for (let k = 0; k < cell.length; k += 1) {
            if (cell[k] === ignore) continue
            const p = boxes[cell[k]]
            if (!p) continue
            if (
              x < p.x + p.w + spacing &&
              p.x < x + w + spacing &&
              y < p.y + p.h + spacing &&
              p.y < y + h + spacing
            ) {
              return true
            }
          }
        }
      }
      return false
    }
    const rectsClash = (a: BubbleRect, b: BubbleRect): boolean =>
      a.x < b.x + b.w + spacing &&
      b.x < a.x + a.w + spacing &&
      a.y < b.y + b.h + spacing &&
      b.y < a.y + a.h + spacing
    /** 与给定矩形冲突的已落位气泡下标（最多收集 limit 个，超了直接返回） */
    const conflictsAt = (box: BubbleRect, limit: number): number[] => {
      const out: number[] = []
      const x0 = Math.floor((box.x - spacing) / CELL)
      const x1 = Math.floor((box.x + box.w + spacing) / CELL)
      const y0 = Math.floor((box.y - spacing) / CELL)
      const y1 = Math.floor((box.y + box.h + spacing) / CELL)
      for (let gy = y0; gy <= y1; gy += 1) {
        for (let gx = x0; gx <= x1; gx += 1) {
          const cell = grid.get(gridKey(gx, gy))
          if (!cell) continue
          for (let k = 0; k < cell.length; k += 1) {
            const idx = cell[k]
            if (out.includes(idx)) continue
            const p = boxes[idx]
            if (p && rectsClash(box, p)) {
              out.push(idx)
              if (out.length > limit) return out
            }
          }
        }
      }
      return out
    }
    const occupy = (index: number, box: BubbleRect): void => {
      boxes[index] = box
      const x0 = Math.floor(box.x / CELL)
      const x1 = Math.floor((box.x + box.w) / CELL)
      const y0 = Math.floor(box.y / CELL)
      const y1 = Math.floor((box.y + box.h) / CELL)
      for (let gy = y0; gy <= y1; gy += 1) {
        for (let gx = x0; gx <= x1; gx += 1) {
          const key = gridKey(gx, gy)
          let cell = grid.get(key)
          if (!cell) {
            cell = []
            grid.set(key, cell)
          }
          cell.push(index)
        }
      }
    }
    /** 从已落位集合中撤回一个气泡（腾挪修复时用） */
    const release = (index: number): void => {
      const box = boxes[index]
      if (!box) return
      const x0 = Math.floor(box.x / CELL)
      const x1 = Math.floor((box.x + box.w) / CELL)
      const y0 = Math.floor(box.y / CELL)
      const y1 = Math.floor((box.y + box.h) / CELL)
      for (let gy = y0; gy <= y1; gy += 1) {
        for (let gx = x0; gx <= x1; gx += 1) {
          const cell = grid.get(gridKey(gx, gy))
          if (!cell) continue
          const pos = cell.indexOf(index)
          if (pos >= 0) cell.splice(pos, 1)
        }
      }
      boxes[index] = null
    }
    const failedIdx: number[] = []
    for (const index of order) {
      const spec = eligible[index]
      const w = spec.w
      const h = spec.h
      const set = sets[index]
      let chosen = -1
      for (let k = 0; k < set.order.length; k += 1) {
        const j = set.order[k]
        const x = set.xy[j * 2]
        const y = set.xy[j * 2 + 1]
        if (clash(x, y, w, h)) continue
        chosen = j
        break
      }
      if (chosen >= 0) {
        occupy(index, { x: set.xy[chosen * 2], y: set.xy[chosen * 2 + 1], w, h })
        total += set.cost[chosen]
      } else {
        failed += 1
        failedIdx.push(index)
      }
    }
    /*
     * 一步腾挪修复：贪心没排下的气泡，若它代价靠前的候选位只被 1~2 个已落位气泡占着，
     * 试着把挡住的那个（或两个）气泡挪到各自的空闲候选位，再把失败气泡放进来。
     * 点密时「先排的把关键空位占死」常常只差这一个换位，修复后整张图就能干净落位。
     */
    for (const index of failedIdx) {
      const spec = eligible[index]
      const set = sets[index]
      const limit = Math.min(set.order.length, 500)
      for (let k = 0; k < limit; k += 1) {
        const j = set.order[k]
        const box: BubbleRect = {
          x: set.xy[j * 2],
          y: set.xy[j * 2 + 1],
          w: spec.w,
          h: spec.h,
        }
        const conflicts = conflictsAt(box, 2)
        if (!conflicts.length) {
          occupy(index, box)
          total += set.cost[j]
          failed -= 1
          break
        }
        if (conflicts.length > 2) continue
        const moved: { idx: number; prev: BubbleRect }[] = []
        let ok = true
        for (const c of conflicts) {
          const prev = boxes[c] as BubbleRect
          const cspec = eligible[c]
          const cset = sets[c]
          release(c)
          let found: BubbleRect | null = null
          let foundCost = 0
          const climit = Math.min(cset.order.length, 400)
          for (let t = 0; t < climit; t += 1) {
            const cj = cset.order[t]
            const cx = cset.xy[cj * 2]
            const cy = cset.xy[cj * 2 + 1]
            if (clash(cx, cy, cspec.w, cspec.h)) continue
            const cbox: BubbleRect = { x: cx, y: cy, w: cspec.w, h: cspec.h }
            if (rectsClash(cbox, box)) continue
            found = cbox
            foundCost = cset.cost[cj]
            break
          }
          if (!found) {
            occupy(c, prev)
            ok = false
            break
          }
          occupy(c, found)
          moved.push({ idx: c, prev })
          total += foundCost
        }
        if (ok) {
          occupy(index, box)
          total += set.cost[j]
          failed -= 1
          break
        }
        // 这次换位走不通：把已经挪开的气泡放回原位，继续试下一个候选
        for (const item of moved) {
          release(item.idx)
          occupy(item.idx, item.prev)
        }
      }
    }
    // 实在没有干净空位的（极小屏 / 极密点位）：选重叠面积最小的候选落位，绝不去压点位
    for (const index of failedIdx) {
      if (boxes[index]) continue
      const spec = eligible[index]
      const w = spec.w
      const h = spec.h
      const set = sets[index]
      let best = -1
      let bestScore = Number.POSITIVE_INFINITY
      for (let k = 0; k < set.order.length; k += 1) {
        const j = set.order[k]
        const x = set.xy[j * 2]
        const y = set.xy[j * 2 + 1]
        let overlap = 0
        for (let q = 0; q < n; q += 1) {
          const p = boxes[q]
          if (p) overlap += overlapArea({ x, y, w, h }, p)
        }
        const score = overlap * 100 + set.cost[j]
        if (score < bestScore) {
          bestScore = score
          best = j
        }
        // 代价按升序排列，后面的候选代价只会更大，提前结束
        if (set.cost[j] >= bestScore) break
      }
      if (best >= 0) {
        occupy(index, { x: set.xy[best * 2], y: set.xy[best * 2 + 1], w, h })
        total += set.cost[best] + 1e6
      }
    }
    return { boxes, failed, cost: total }
  }

  const base = eligible.map((_, i) => i)
  const orders: number[][] = [base, [...base].reverse()]
  // 点位密的时候多试几种落位顺序，避免先排的把关键空位占死
  const restarts = n > 18 ? 8 : 4
  for (let t = 0; t < restarts; t += 1) {
    let seed = 0x9e3779b9 ^ ((t + 1) * 2654435761)
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 4294967296
    }
    const shuffled = [...base]
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1))
      ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
    }
    orders.push(shuffled)
  }
  let bestRun = run(base)
  if (bestRun.failed === 0) {
    // 第一轮已经全部干净落位：只再试一次逆序（换个先后顺序挑更贴近点位的布局），
    // 不再跑 8 轮随机重排 —— 随机重排只在有点位排不下、需要腾挪时才有价值。
    const reverseRun = run(orders[1])
    if (reverseRun.failed === 0 && reverseRun.cost < bestRun.cost) bestRun = reverseRun
  } else {
    for (let o = 1; o < orders.length; o += 1) {
      const result = run(orders[o])
      if (
        result.failed < bestRun.failed ||
        (result.failed === bestRun.failed && result.cost < bestRun.cost)
      ) {
        bestRun = result
      }
    }
  }

  const placements: BubblePlacement[] = []
  for (let i = 0; i < n; i += 1) {
    const spec = eligible[i]
    const dot = dotById.get(spec.id) ?? { id: spec.id, x: spec.x, y: spec.y, r: 0 }
    const box = bestRun.boxes[i]
    if (!box) continue
    const clean = !hitsDot(box, dot)
    const cx = box.x + box.w / 2
    const cy = box.y + box.h / 2
    placements.push({
      id: spec.id,
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      side: sideOf(box, dot.x, dot.y),
      anchorX: dot.x,
      anchorY: dot.y,
      leader: leaderOf(box, dot, leaderInset),
      offset: Math.abs(cx - dot.x) + Math.abs(cy - dot.y),
      clean,
    })
  }
  return { placements, failed: bestRun.failed, cost: bestRun.cost }
}

/**
 * 排版入口。按 specs 顺序返回落位结果（锚点已移出可视区的会被跳过）。
 *
 * 主边界内全部干净落位就结束；若给了 fallbackBounds 且主边界排不下，
 * 再在「主边界 ∪ fallbackBounds」上重排一次（主边界内的位置优先），
 * 取失败更少的一轮。
 */
/** 最近几次排版结果：相同气泡 / 点位 / 边界 / 视图下直接复用，避免首屏多次重排重复求解 */
const layoutMemo = new Map<string, BubblePlacement[]>()
const LAYOUT_MEMO_MAX = 8

function layoutMemoKey(
  specs: BubbleSpec[],
  dots: BubbleDot[],
  bounds: BubbleBounds,
  options: BubbleLayoutOptions,
): string {
  const parts: string[] = [
    `${bounds.minX.toFixed(2)},${bounds.minY.toFixed(2)},${bounds.maxX.toFixed(2)},${bounds.maxY.toFixed(2)}`,
    `${options.inset ?? 4},${options.gap ?? 4},${options.leaderInset ?? 6},${options.spacing ?? 4},${options.includeOffscreen ? 1 : 0}`,
  ]
  const fb = options.fallbackBounds
  if (fb) {
    parts.push(`fb:${fb.minX.toFixed(2)},${fb.minY.toFixed(2)},${fb.maxX.toFixed(2)},${fb.maxY.toFixed(2)}`)
  }
  for (const rect of options.obstacles ?? []) {
    parts.push(`o:${rect.x.toFixed(1)},${rect.y.toFixed(1)},${rect.w.toFixed(1)},${rect.h.toFixed(1)}`)
  }
  for (const rect of options.avoid ?? []) {
    parts.push(`a:${rect.x.toFixed(1)},${rect.y.toFixed(1)},${rect.w.toFixed(1)},${rect.h.toFixed(1)}`)
  }
  for (const dot of dots) {
    parts.push(`d:${dot.id},${dot.x.toFixed(2)},${dot.y.toFixed(2)},${dot.r.toFixed(2)},${dot.tipR?.toFixed(2) ?? ''}`)
  }
  for (const spec of specs) {
    const tangent = spec.tangent
      ? `${spec.tangent[0].toFixed(3)},${spec.tangent[1].toFixed(3)}`
      : ''
    const prior = spec.prior ? `${spec.prior[0].toFixed(1)},${spec.prior[1].toFixed(1)}` : ''
    parts.push(
      `s:${spec.id},${spec.x.toFixed(2)},${spec.y.toFixed(2)},${spec.w.toFixed(2)},${spec.h.toFixed(2)},${tangent},${prior}`,
    )
  }
  return parts.join('|')
}

function clonePlacements(list: BubblePlacement[]): BubblePlacement[] {
  return list.map((item) => ({ ...item, leader: { ...item.leader } }))
}

export function layoutBubbles(
  specs: BubbleSpec[],
  dots: BubbleDot[],
  bounds: BubbleBounds,
  options: BubbleLayoutOptions = {},
): BubblePlacement[] {
  const memoKey = layoutMemoKey(specs, dots, bounds, options)
  const memo = layoutMemo.get(memoKey)
  if (memo) return clonePlacements(memo)
  const computed = layoutBubblesUncached(specs, dots, bounds, options)
  if (layoutMemo.size >= LAYOUT_MEMO_MAX) layoutMemo.clear()
  layoutMemo.set(memoKey, clonePlacements(computed))
  return computed
}

function layoutBubblesUncached(
  specs: BubbleSpec[],
  dots: BubbleDot[],
  bounds: BubbleBounds,
  options: BubbleLayoutOptions = {},
): BubblePlacement[] {
  const primaryBounds = bounds
  const primary = solve(specs, dots, primaryBounds, options, primaryBounds, primaryBounds)
  const fallback = options.fallbackBounds
  let placements = primary.placements
  if (primary.failed !== 0 && fallback) {
    const union = unionBounds(primaryBounds, fallback)
    const expanded = solve(specs, dots, union, options, primaryBounds, primaryBounds)
    if (expanded.failed < primary.failed) placements = expanded.placements
  }
  if (!options.includeOffscreen) return placements
  // 主边界外（超出 16px 容差、被 solve 跳过的）点位补一份确定性气泡：
  // 放在点位附近、沿路走向的优先侧，避开已落位气泡与点位，屏幕外部分由地图层裁剪。
  const placedIds = new Set(placements.map((item) => item.id))
  const out = [...placements]
  const spacing = options.spacing ?? 4
  const dotById = new Map(dots.map((dot) => [dot.id, dot]))
  for (const spec of specs) {
    if (placedIds.has(spec.id)) continue
    const dot = dotById.get(spec.id) ?? {
      id: spec.id,
      x: spec.x,
      y: spec.y,
      r: 0,
    }
    out.push(placeOffscreen(spec, dot, primaryBounds, options, out, dots, spacing))
  }
  return out
}

/** 主边界外的点位气泡：就近选一个不压点位 / 不压其它气泡的方位（不限制在视野内） */
function placeOffscreen(
  spec: BubbleSpec,
  dot: BubbleDot,
  bounds: BubbleBounds,
  options: BubbleLayoutOptions,
  occupied: BubblePlacement[],
  dots: BubbleDot[],
  spacing: number,
): BubblePlacement {
  const w = spec.w
  const h = spec.h
  const leaderInset = options.leaderInset ?? 6
  const horizontal = !spec.tangent || Math.abs(spec.tangent[0]) >= Math.abs(spec.tangent[1])
  const midX = (bounds.minX + bounds.maxX) / 2
  const midY = (bounds.minY + bounds.maxY) / 2
  // 朝向视野中心的一侧优先：点位平移进视野时气泡不会比点位晚太多出现
  const sides: BubbleSide[] = horizontal
    ? dot.y < midY
      ? ['below', 'above']
      : ['above', 'below']
    : dot.x < midX
      ? ['right', 'left']
      : ['left', 'right']
  const baseR = dot.r > 0 ? dot.r : 2
  let best: { rect: BubbleRect; side: BubbleSide; score: number } | null = null
  let fallback: { rect: BubbleRect; side: BubbleSide; score: number } | null = null
  const rectFor = (side: BubbleSide, gap: number): BubbleRect => {
    const r = baseR + gap
    if (side === 'above') return { x: dot.x - w / 2, y: dot.y - r - h, w, h }
    if (side === 'below') return { x: dot.x - w / 2, y: dot.y + r, w, h }
    if (side === 'left') return { x: dot.x - r - w, y: dot.y - h / 2, w, h }
    return { x: dot.x + r, y: dot.y - h / 2, w, h }
  }
  for (let s = 0; s < sides.length; s += 1) {
    const side = sides[s]
    for (let level = 0; level < 14; level += 1) {
      const gap = 2 + level * 6
      const rect = rectFor(side, gap)
      let overlap = 0
      for (const other of occupied) {
        overlap += overlapArea(
          { x: rect.x - spacing, y: rect.y - spacing, w: rect.w + spacing * 2, h: rect.h + spacing * 2 },
          other,
        )
      }
      let dotBlocked = false
      for (const d of dots) {
        if (hitsDot(rect, d)) {
          dotBlocked = true
          break
        }
      }
      const score = edgeDistance(rect, dot.x, dot.y) + s * 18 + overlap * 40 + (dotBlocked ? 500 : 0)
      if (!fallback || score < fallback.score) fallback = { rect, side, score }
      if (overlap === 0 && !dotBlocked) {
        if (!best || score < best.score) best = { rect, side, score }
      }
    }
  }
  const chosen = best ?? fallback ?? { rect: rectFor(sides[0], 2), side: sides[0], score: 0 }
  const box = { x: chosen.rect.x, y: chosen.rect.y, w, h }
  return {
    id: spec.id,
    ...box,
    side: chosen.side,
    anchorX: dot.x,
    anchorY: dot.y,
    leader: leaderOf(box, dot, leaderInset),
    offset: Math.abs(box.x + w / 2 - dot.x) + Math.abs(box.y + h / 2 - dot.y),
    clean: true,
    offscreen: true,
  }
}
