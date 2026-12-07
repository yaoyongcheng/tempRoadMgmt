import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { MapFeature, MapGeneratorOutput, MapLabel } from '@/types'
import { loadSiteMap } from '@/api/map'
import { ApiError } from '@/api/http'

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

  const features = computed<MapFeature[]>(() => output.value.features)
  const roads = computed<MapFeature[]>(() =>
    output.value.features.filter(
      (feature) => feature.type === 'ROAD' && feature.geometry.kind === 'polyline',
    ),
  )
  const baseContent = computed(() => output.value.base.content)

  /**
   * 建筑名标签（后端算好的锚点 + 建筑尺寸）。
   *
   * 老快照没有这个字段时返回空数组，画布上就继续用底图里烘焙的那一层标签，
   * 不会出现「一升级就一片空白」。
   */
  const labels = computed<MapLabel[]>(() => output.value.labels ?? [])

  /**
   * 视口坐标系以「底图 SVG 自带的 viewBox」为准。
   *
   * 叠加层的要素坐标是相对底图 viewBox 的，两者一旦不一致（接口里的 viewBox 与
   * SVG 里写的不一样），整层要素就会被拉伸/错位，看着就像地图「转向了」。
   * 这里统一从底图里读，接口字段只作兜底。
   */
  const viewBox = computed(() => {
    const fromSvg = parseViewBox(output.value.base.content)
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

  async function load(force = false): Promise<void> {
    if (pending) return pending
    if (loaded.value && !force) return
    loading.value = true
    error.value = ''
    pending = (async () => {
      try {
        output.value = await loadSiteMap()
        loaded.value = true
      } catch (err) {
        error.value = err instanceof ApiError ? err.message : '地图加载失败'
      } finally {
        loading.value = false
        pending = null
      }
    })()
    return pending
  }

  function ensure(): Promise<void> {
    return load(false)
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
    viewBox,
    baseContent,
    ready,
    loading,
    error,
    load,
    ensure,
    feature,
    roadLength,
  }
})
