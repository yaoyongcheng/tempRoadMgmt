import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { fetchReasonHistory, syncReasonHistory } from '@/api/service'
import {
  MAX_REASON_HISTORY,
  normalizeReasonHistory,
  readLocalReasonHistory,
  writeLocalReasonHistory,
} from '@/utils/reasonHistory'
import { useAuthStore } from './auth'

/**
 * 申请原因历史（按当前登录用户）
 *
 * 服务端 `user_reason_history` 为权威数据：
 * - 每次进入新建 / 填写页都向服务端拉取最近 5 条；
 * - 保存 / 提交申请时后端已自动写入，前端只同步更新本地缓存，下次进入自然能读到；
 * - 若服务端为空而本浏览器有升级前的旧缓存，则自动合并上传到服务端，避免旧记录丢失；
 * - 接口失败（离线等）时退回本地缓存兜底展示。
 */
export const useReasonHistoryStore = defineStore('reasonHistory', () => {
  const auth = useAuthStore()

  const items = ref<string[]>([])
  const loading = ref(false)
  const loaded = ref(false)

  let seq = 0
  let currentUser = ''
  let loadingPromise: Promise<void> | null = null

  function reset(userId: string): void {
    currentUser = userId
    seq += 1
    loadingPromise = null
    loading.value = false
    loaded.value = false
    items.value = userId ? readLocalReasonHistory(userId) : []
  }

  watch(
    () => auth.user?.id ?? '',
    (userId) => {
      reset(userId)
      if (userId) void load()
    },
    { immediate: true },
  )

  /** 拉取服务端历史；首次升级时把本地旧缓存合并上传 */
  function load(): Promise<void> {
    const userId = auth.user?.id ?? ''
    if (!userId) {
      items.value = []
      loaded.value = true
      return Promise.resolve()
    }
    if (loadingPromise) return loadingPromise

    const mySeq = ++seq
    loading.value = true
    const local = readLocalReasonHistory(userId)
    // 先展示本地缓存，避免弱网下历史区域长时间空白
    if (local.length) items.value = local

    loadingPromise = (async () => {
      try {
        let remote = normalizeReasonHistory((await fetchReasonHistory()).items)
        if (!remote.length && local.length) {
          // 旧版历史只在当前浏览器本地：合并到数据库，其它浏览器登录后也能看到
          remote = normalizeReasonHistory((await syncReasonHistory(local)).items)
        }
        if (mySeq !== seq || currentUser !== userId) return
        items.value = remote
        writeLocalReasonHistory(userId, remote)
      } catch {
        if (mySeq !== seq || currentUser !== userId) return
        items.value = local
      } finally {
        if (mySeq === seq) {
          loaded.value = true
          loading.value = false
          loadingPromise = null
        }
      }
    })()
    return loadingPromise
  }

  /** 保存 / 提交成功后同步更新内存与本地缓存（数据库已由后端写入） */
  function remember(reason: string): void {
    const userId = auth.user?.id ?? ''
    const text = reason.trim()
    if (!userId || !text) return
    const next = [text, ...items.value.filter((item) => item !== text)].slice(0, MAX_REASON_HISTORY)
    items.value = next
    writeLocalReasonHistory(userId, next)
  }

  return { items, loading, loaded, load, remember }
})
