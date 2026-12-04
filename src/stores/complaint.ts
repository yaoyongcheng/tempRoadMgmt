import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { Complaint, ComplaintStatus } from '@/types'
import { mapComplaint } from '@/api/mappers'
import {
  createComplaint,
  getComplaint,
  listComplaints,
  replyComplaint as replyComplaintApi,
} from '@/api/service'
import { ApiError } from '@/api/http'

/**
 * 现场投诉（接口驱动）
 *
 * 劳务提交、场保部回复，写操作后直接以服务端返回的投诉对象为准。
 */
export const useComplaintStore = defineStore('complaint', () => {
  const complaints = ref<Complaint[]>([])
  const loading = ref(false)
  const error = ref('')
  const loaded = ref(false)

  const pendingCount = computed(
    () => complaints.value.filter((item) => item.status === 'SUBMITTED').length,
  )

  async function loadList(status?: ComplaintStatus): Promise<void> {
    loading.value = true
    error.value = ''
    try {
      const page = await listComplaints(status)
      complaints.value = page.items.map(mapComplaint)
      loaded.value = true
    } catch (err) {
      error.value = err instanceof ApiError ? err.message : '投诉列表加载失败'
    } finally {
      loading.value = false
    }
  }

  function find(id: string): Complaint | undefined {
    return complaints.value.find((item) => item.id === id)
  }

  /** 列表里没有时（例如直接打开链接）单独拉一次详情 */
  async function loadDetail(id: string): Promise<Complaint | undefined> {
    const cached = find(id)
    if (cached) return cached
    try {
      const item = mapComplaint(await getComplaint(id))
      if (!find(item.id)) complaints.value = [item, ...complaints.value]
      return item
    } catch (err) {
      error.value = err instanceof ApiError ? err.message : '投诉详情加载失败'
      return undefined
    }
  }

  async function submitComplaint(input: {
    appId: string
    reason: string
    photos: string[]
  }): Promise<Complaint> {
    const item = mapComplaint(
      await createComplaint(input.appId, {
        reason: input.reason.trim(),
        photos: input.photos.slice(0, 3),
      }),
    )
    complaints.value = [item, ...complaints.value.filter((row) => row.id !== item.id)]
    return item
  }

  async function replyComplaint(id: string, opinion: string): Promise<boolean> {
    const saved = mapComplaint(await replyComplaintApi(id, opinion.trim()))
    complaints.value = complaints.value.map((item) => (item.id === saved.id ? saved : item))
    return true
  }

  return {
    complaints,
    loading,
    error,
    loaded,
    pendingCount,
    loadList,
    loadDetail,
    find,
    submitComplaint,
    replyComplaint,
  }
})
