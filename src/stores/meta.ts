import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { MetaData } from '@/types'
import { PURPOSES, REJECT_PRESETS, SAFETY_OPTIONS, VEHICLE_TYPES } from '@/types'
import { fetchMeta } from '@/api/service'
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
    { value: 'APPROVED', label: '已通过' },
    { value: 'REJECTED', label: '已驳回' },
    { value: 'EXPIRED', label: '已完成' },
  ],
  complaintStatuses: [
    { value: 'SUBMITTED', label: '待回复' },
    { value: 'REPLIED', label: '已回复' },
  ],
  maxSegments: 3,
  maxSubmitSegments: 1,
  minSegmentMeters: 10,
  maxPhotos: 3,
  conflictOverlapMinutes: 30,
  deadline: '15:30',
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

  let pending: Promise<void> | null = null

  async function load(force = false): Promise<void> {
    if (pending) return pending
    if (loaded.value && !force) return
    loading.value = true
    error.value = ''
    pending = (async () => {
      try {
        data.value = await fetchMeta()
        loaded.value = true
      } catch (err) {
        error.value = err instanceof ApiError ? err.message : '字典加载失败'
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

  return { data, loaded, loading, error, load, ensure }
})
