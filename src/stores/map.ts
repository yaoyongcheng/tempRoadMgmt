import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { MapFeature, MapGeneratorOutput } from '@/types'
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
  const viewBox = computed(() => output.value.base.viewBox)
  const baseContent = computed(() => output.value.base.content)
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
