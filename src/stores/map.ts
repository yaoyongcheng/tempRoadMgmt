import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { MapFeature, MapGeneratorOutput, MapLabel } from '@/types'
import { loadSiteMap, toMapOutput } from '@/api/map'
import { ApiError } from '@/api/http'
import { fetchMapDistricts } from '@/api/service'
import type { MapDistrictVO, SiteMapVO } from '@/api/vo'

const EMPTY: MapGeneratorOutput = {
  version: '',
  generator: '',
  projectName: '',
  updatedAt: '',
  base: { kind: 'svg', viewBox: '0 0 400 520', content: '' },
  features: [],
}

/** 从底图 SVG 字符串里取 viewBox（`0 0 400 308` 这种），取不到返回空串 */
function parseViewBox(svg: string): string {
  const match = /viewBox\s*=\s*["']([^"']+)["']/i.exec(svg)
  if (!match) return ''
  const parts = match[1].trim().split(/[\s,]+/).map(Number)
  if (parts.length !== 4 || parts.some((value) => !Number.isFinite(value))) return ''
  return parts.join(' ')
}

/** 底图里的市政路名（白名单）：锚点用 viewBox 单位，angle 与 SVG rotate 一致 */
export interface RoadLabel {
  name: string
  x: number
  y: number
  angle: number
}

/**
 * 地图数据（GET /api/map/site）
 *
 * 登录后由路由守卫预热；页面只读，刷新按钮走 `load(true)`。
 */
export const useMapStore = defineStore('map', () => {
  const output = ref<MapGeneratorOutput>({ ...EMPTY })
  const loading = ref(false)
  const error = ref('')
  const loaded = ref(false)

  let pending: Promise<void> | null = null
  let generation = 0

  /* ------------------------- 占道区域（划片区） ------------------------- */
  /** 移动端新建申请 / 选路段用的 A/B/C/D 片区及其道路范围 */
  const districts = ref<MapDistrictVO[]>([])
  const districtsLoading = ref(false)
  const districtsError = ref('')
  const districtsLoaded = ref(false)
  let districtsPending: Promise<void> | null = null

  /* ------------------------- 地图视野与市政路名 ------------------------- */

  interface ContextRoadLine {
    stroke: string
    points: [number, number][]
  }

  /** 底图里画着的厂区外围道路（`<g class="context-roads">` 下的 polyline） */
  function contextRoadLines(svg: string): ContextRoadLine[] {
    const group = svg.match(/<g\s+class="context-roads"[\s\S]*?<\/g>/i)?.[0] ?? ''
    const out: ContextRoadLine[] = []
    for (const tag of group.match(/<polyline[^>]*>/gi) ?? []) {
      const stroke = (/stroke="([^"]+)"/i.exec(tag)?.[1] ?? '').toUpperCase()
      const nums = (/points="([^"]+)"/i.exec(tag)?.[1] ?? '').match(/-?\d+(?:\.\d+)?/g) ?? []
      const points: [number, number][] = []
      for (let i = 0; i + 1 < nums.length; i += 2) points.push([Number(nums[i]), Number(nums[i + 1])])
      if (points.length >= 2) out.push({ stroke, points })
    }
    return out
  }

  /** 沿折线按长度比例取一个点，角度取该段的走向（规整到 -90..90，字不倒着写） */
  function pointAtRatio(points: [number, number][], ratio: number): RoadLabel | null {
    if (points.length < 2) return null
    const lens: number[] = []
    let total = 0
    for (let i = 1; i < points.length; i += 1) {
      const len = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
      lens.push(len)
      total += len
    }
    if (!total) return null
    let rest = total * Math.min(Math.max(ratio, 0), 1)
    for (let i = 0; i < lens.length; i += 1) {
      if (rest <= lens[i] || i === lens.length - 1) {
        const t = lens[i] ? Math.min(rest / lens[i], 1) : 0
        const a = points[i]
        const b = points[i + 1]
        let angle = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI
        if (angle > 90 || angle < -90) angle += 180
        return {
          name: '',
          x: a[0] + (b[0] - a[0]) * t,
          y: a[1] + (b[1] - a[1]) * t,
          angle,
        }
      }
      rest -= lens[i]
    }
    return null
  }

  const GOLD_ROAD = '#FFF0BB'

  /**
   * 外围市政路名的锚点（武威路 / 黄金园路辅路 / 黄金园路）。
   *
   * 现在这层叠加整体下线了（后端 contextRoads 为空，底图里没有 context-roads
   * 折线），所以这里取不到线、也画不出路名 —— 保留这段是为了叠加层恢复时不用重写。
   * 原来不沿用底图烘焙的那一份：烘焙时按旧视野把越界的点夹回画面内，武威路被挤到
   * 左上角空白处、离开道路带；这里直接从 `context-roads` 的折线上按比例取点。
   */
  const rawRoadLabels = computed<RoadLabel[]>(() => {
    const lines = contextRoadLines(output.value.base.content)
    const gold = lines.filter((line) => line.stroke === GOLD_ROAD).sort((a, b) => b.points.length - a.points.length)
    const white = lines.filter((line) => line.stroke === '#FFFFFF').sort((a, b) => b.points[0][0] - a.points[0][0])
    const out: RoadLabel[] = []
    const north = gold[gold.length - 1]
    const full = gold[0]
    const service = white[0]
    if (north) {
      // 北段整条都在画面顶边之外，取靠近南端的位置（0.85），名字才不会被裁在边框上
      const label = pointAtRatio(north.points, 0.85)
      if (label) out.push({ ...label, name: '武威路' })
    }
    if (service) {
      const label = pointAtRatio(service.points, 0.35)
      if (label) out.push({ ...label, name: '黄金园路辅路' })
    }
    if (full) {
      const label = pointAtRatio(full.points, 0.72)
      if (label) out.push({ ...label, name: '黄金园路' })
    }
    return out
  })

  /**
   * 视野：原 viewBox 加上「黄金园路 + 辅路」的完整走向。
   *
   * 外围市政路整层下线后，底图里已经没有这些折线，这里读不到就保持原视野
   * （0 0 400 308，只框厂区）；以后叠加层恢复时自动重新外扩，顶部最多多留 74 个单位。
   */
  const rectViewBox = computed(() => {
    const raw = output.value.base.content
    const base = parseViewBox(raw).split(' ').map(Number)
    const [ox, oy, ow, oh] = base.length === 4 ? base : [0, 0, 400, 308]
    const lines = contextRoadLines(raw).filter(
      (line) => line.stroke === GOLD_ROAD || line.stroke === '#FFFFFF' || line.stroke === '#C9D0D8',
    )
    let minX = ox
    let maxX = ox + ow
    let minY = oy
    let maxY = oy + oh
    for (const line of lines) {
      for (const point of line.points) {
        minX = Math.min(minX, point[0])
        maxX = Math.max(maxX, point[0])
        minY = Math.min(minY, point[1])
        maxY = Math.max(maxY, point[1])
      }
    }
    const pad = 6
    // 没有外围道路（或换了一版没有 context-roads 的快照）时视野保持原样
    if (lines.length) minY = Math.max(minY - pad, oy - 74)
    const left = lines.length ? Math.min(ox, minX - pad) : ox
    const right = lines.length ? Math.max(ox + ow, maxX + pad) : ox + ow
    const bottom = lines.length ? Math.max(oy + oh, maxY + pad) : oy + oh
    return { x: left, y: minY, w: right - left, h: bottom - minY }
  })

  function round1(value: number): number {
    return Math.round(value * 10) / 10
  }

  /**
   * 视野往左上扩出来的那块是负坐标，画布上不好处理（叠加层、屏幕层都按 0 起点算）。
   * 这里把**所有**内容整体平移回正区间：底图包一层 translate，要素与标签同步加同样的
   * 偏移，viewBox 于是仍是 `0 0 W H`，交互换算、命中、拖动全都不受影响。
   */
  const viewShift = computed(() => ({ x: -rectViewBox.value.x, y: -rectViewBox.value.y }))

  const features = computed<MapFeature[]>(() => {
    const shift = viewShift.value
    if (!shift.x && !shift.y) return output.value.features
    return output.value.features.map((feature) => {
      if (feature.geometry.kind !== 'polyline') return feature
      return {
        ...feature,
        geometry: {
          ...feature.geometry,
          points: feature.geometry.points.map(
            ([x, y]) => [x + shift.x, y + shift.y] as [number, number],
          ),
        },
      }
    })
  })

  const roads = computed<MapFeature[]>(() =>
    features.value.filter((feature) => feature.type === 'ROAD' && feature.geometry.kind === 'polyline'),
  )

  /** 建筑名锚点同样平移，才能和底图、道路对齐 */
  const labels = computed<MapLabel[]>(() => {
    const shift = viewShift.value
    const list = output.value.labels ?? []
    if (!shift.x && !shift.y) return list
    return list.map((label) => ({ ...label, x: label.x + shift.x, y: label.y + shift.y }))
  })

  /** 画布/屏幕层用的路名：坐标已平移到视口坐标系 */
  const roadLabels = computed<RoadLabel[]>(() => {
    const shift = viewShift.value
    return rawRoadLabels.value.map((label) => ({ ...label, x: label.x + shift.x, y: label.y + shift.y }))
  })

  /** 按后端烘焙层的样式重建这三条路名（分享图片走这份） */
  function contextLabelsSvg(labels: RoadLabel[]): string {
    if (!labels.length) return ''
    const texts = labels
      .map(
        (label) =>
          `<text x="${round1(label.x)}" y="${round1(label.y)}" font-size="7" transform="rotate(${round1(
            label.angle,
          )} ${round1(label.x)} ${round1(label.y)})">${label.name}</text>`,
      )
      .join('')
    return (
      '<g class="context-labels" fill="#5D6B7A" font-size="7" font-weight="600" text-anchor="middle"' +
      ` font-family="-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif"` +
      ` paint-order="stroke" stroke="#FFFFFF" stroke-width="1.6" stroke-linejoin="round">${texts}</g>`
    )
  }

  /**
   * 底图内容：换掉烘焙的市政路名，再把整幅图平移回正区间、viewBox 归零。
   *
   * - `context-labels` 整组换成新算的三条（其余路名、桥名仍不显示）；
   * - 外面包一层 `translate(shift)`，配合 viewBox `0 0 W H`，叠加层不用改坐标原点；
   * - 底色矩形一起放大，外扩出来的边缘不会是透明的；
   * - 画布上的路名由 SiteMapView 用屏幕坐标层重绘（字号恒定、缩放不糊），
   *   启用叠加层时用 `.map-canvas.is-labeled svg g.context-labels{display:none}` 藏掉。
   */
  const baseContent = computed(() => {
    const raw = output.value.base.content
    if (!raw) return raw
    const box = rectViewBox.value
    const shift = viewShift.value

    let inner = raw
    const group = inner.match(/<g\s+class="context-labels"[\s\S]*?<\/g>/i)?.[0]
    if (group) inner = inner.split(group).join(contextLabelsSvg(rawRoadLabels.value))

    const open = inner.indexOf('>', inner.indexOf('<svg')) + 1
    const close = inner.lastIndexOf('</svg>')
    if (open <= 0 || close < 0) return inner
    const body = inner.slice(open, close)
    const xmlns = /xmlns="[^"]*"/.exec(inner)?.[0] ?? 'xmlns="http://www.w3.org/2000/svg"'
    return (
      `<svg ${xmlns} viewBox="0 0 ${round1(box.w)} ${round1(box.h)}">` +
      `<rect x="0" y="0" width="${round1(box.w)}" height="${round1(box.h)}" fill="#EDEFF2"/>` +
      `<g transform="translate(${round1(shift.x)} ${round1(shift.y)})">${body}</g>` +
      `</svg>`
    )
  })

  /**
   * 视口坐标系以「底图 SVG 自带的 viewBox」为准。
   *
   * 叠加层的要素坐标是相对底图 viewBox 的，两者一旦不一致（接口里的 viewBox 与
   * SVG 里写的不一样），整层要素就会被拉伸/错位，看着就像地图「转向了」。
   * 这里统一从底图里读，接口字段只作兜底。
   */
  const viewBox = computed(() => {
    // 读「处理后」的底图：视野可能为了容纳外围市政路做过外扩，叠加层必须跟着走
    const fromSvg = parseViewBox(baseContent.value)
    const declared = output.value.base.viewBox
    if (fromSvg && declared && fromSvg !== declared) {
      console.warn('[map] 底图 viewBox 与接口声明不一致，已按底图为准', {
        svg: fromSvg,
        declared,
      })
    }
    return fromSvg || declared
  })

  const ready = computed(() => output.value.features.length > 0)

  async function loadDistricts(force = false): Promise<void> {
    if (districtsPending) {
      if (!force) return districtsPending
      await districtsPending
    }
    if (districtsLoaded.value && !force) return
    districtsLoading.value = true
    districtsError.value = ''
    const seq = generation
    districtsPending = (async () => {
      try {
        const result = await fetchMapDistricts()
        if (seq !== generation) return
        districts.value = result
        districtsLoaded.value = true
      } catch (err) {
        if (seq !== generation) return
        districtsError.value = err instanceof ApiError ? err.message : '占道区域加载失败'
      } finally {
        if (seq === generation) {
          districtsLoading.value = false
          districtsPending = null
        }
      }
    })()
    return districtsPending
  }

  async function load(force = false): Promise<void> {
    if (pending) {
      if (!force) return pending
      // 强制刷新时先等上一轮结束，避免拿到旧数据后不再重拉
      await pending
    }
    if (loaded.value && !force) return
    loading.value = true
    error.value = ''
    const seq = generation
    pending = (async () => {
      try {
        const result = await loadSiteMap()
        if (seq !== generation) return
        output.value = result
        loaded.value = true
      } catch (err) {
        if (seq !== generation) return
        error.value = err instanceof ApiError ? err.message : '地图加载失败'
      } finally {
        if (seq === generation) {
          loading.value = false
          pending = null
        }
      }
    })()
    return pending
  }

  function ensure(): Promise<void> {
    return Promise.all([load(false), loadDistricts(false)]).then(() => undefined)
  }

  /**
   * 用批量接口（overview-bundle）里附带的地图数据直接填充 store，
   * 与 `load()` 写同一份结构；总图首屏因此不必再单独请求 /map/site。
   */
  function applySite(vo: SiteMapVO): void {
    output.value = toMapOutput(vo)
    loaded.value = true
    error.value = ''
  }

  /** 切换项目 / 切换账号时清空地图与片区缓存，并让仍在途的旧请求失效 */
  function reset(): void {
    generation += 1
    pending = null
    districtsPending = null
    output.value = { ...EMPTY, base: { ...EMPTY.base }, features: [] }
    loading.value = false
    error.value = ''
    loaded.value = false
    districts.value = []
    districtsLoading.value = false
    districtsError.value = ''
    districtsLoaded.value = false
  }

  function feature(id: string): MapFeature | undefined {
    return output.value.features.find((item) => item.id === id)
  }

  function roadLength(id: string): number {
    const item = feature(id)
    return item && item.geometry.kind === 'polyline' ? item.geometry.lengthM : 0
  }

  return {
    output,
    features,
    roads,
    labels,
    roadLabels,
    viewBox,
    baseContent,
    /** 内容整体平移量（地图原始坐标 → 画布坐标）；提交原始坐标给后端时需减回去 */
    viewShift,
    ready,
    loading,
    error,
    load,
    ensure,
    applySite,
    reset,
    feature,
    roadLength,
    districts,
    districtsLoading,
    districtsError,
    districtsLoaded,
    loadDistricts,
  }
})
