import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { MetaData } from '@/types'
import { PURPOSES, REJECT_PRESETS, SAFETY_OPTIONS, VEHICLE_TYPES } from '@/types'
import { fetchMeta } from '@/api/service'
import { DEFAULT_MAP_LEGENDS, resetActiveLegends, setActiveLegends } from '@/utils/mapLegends'
import type { MetaVO } from '@/api/vo'
import { ApiError } from '@/api/http'

/** 兜底字典：接口不可用时表单仍可填写，提交时由后端做最终校验 */
const FALLBACK: MetaData = {
  purposes: PURPOSES,
  vehicleTypes: VEHICLE_TYPES,
  safetyMeasures: SAFETY_OPTIONS,
  rejectPresets: REJECT_PRESETS,
  occupyTypes: [
    { value: 'FULL', label: '全占' },
    { value: 'HALF', label: '半占' },
  ],
  statuses: [
    { value: 'DRAFT', label: '草稿' },
    { value: 'PENDING', label: '待审批' },
    { value: 'SITE_PENDING', label: '预审批' },
    { value: 'APPROVED', label: '已审批' },
    { value: 'REJECTED', label: '已驳回' },
  ],
  maxSegments: 3,
  maxSubmitSegments: 1,
  minSegmentMeters: 10,
  maxPhotos: 3,
  // 0 = 同路段占道时段只要重叠（>0 分钟）就算冲突；后端 OCCUPY_CONFLICT_OVERLAP_MINUTES 同口径
  conflictOverlapMinutes: 0,
  deadline: '15:30',
  legends: DEFAULT_MAP_LEGENDS,
}

/**
 * 业务字典（GET /api/meta）
 *
 * 用途、车辆类型、安全措施、驳回常用语都以后端为准，避免前后端各写一套。
 */
export const useMetaStore = defineStore('meta', () => {
  const data = ref<MetaData>(FALLBACK)
  const loaded = ref(false)
  const loading = ref(false)
  const error = ref('')

  // 初始 / 切换账号未加载字典前，图例运行时回到内置默认，避免沿用上一个账号的配置
  resetActiveLegends()

  let pending: Promise<void> | null = null
  let generation = 0

  async function load(force = false): Promise<void> {
    if (pending) return pending
    if (loaded.value && !force) return
    loading.value = true
    error.value = ''
    const seq = generation
    pending = (async () => {
      try {
        const result = await fetchMeta()
        if (seq !== generation) return
        applyMeta(result)
      } catch (err) {
        if (seq !== generation) return
        error.value = err instanceof ApiError ? err.message : '字典加载失败'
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
    return load(false)
  }

  /** 用批量接口（overview-bundle）里附带的字典直接填充 store，与 `load()` 同构 */
  function applyMeta(vo: MetaVO): void {
    // 旧版服务端不返回 legends 时使用内置默认；数组（含空数组）按服务端启用配置生效
    const legends = Array.isArray(vo.legends) ? vo.legends : DEFAULT_MAP_LEGENDS
    data.value = { ...vo, legends }
    loaded.value = true
    error.value = ''
    setActiveLegends(legends)
  }

  /** 切换项目 / 切换账号时回到内置兜底字典，让仍在途的旧请求失效 */
  function reset(): void {
    generation += 1
    pending = null
    data.value = FALLBACK
    loaded.value = false
    loading.value = false
    error.value = ''
    resetActiveLegends()
  }

  return { data, loaded, loading, error, load, ensure, applyMeta, reset }
})
