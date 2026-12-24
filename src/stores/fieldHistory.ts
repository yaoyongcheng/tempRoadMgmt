import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { fetchApplicationFieldHistory } from '@/api/service'
import { useAuthStore } from './auth'

/** 每个字段最多保留的历史记录条数 */
export const FIELD_HISTORY_MAX = 20

const STORAGE_PREFIX = 'hz-occupy-field-history-v1'

export interface FieldHistoryValues {
  unitShort?: string
  applicantUnit?: string
  contact?: string
  phone?: string
}

interface FieldHistorySnapshot {
  unitShorts: string[]
  applicantUnits: string[]
  contacts: string[]
  phones: string[]
}

function storageKey(userId: string): string {
  return `${STORAGE_PREFIX}:${userId}`
}

function normalizeList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const text = item.trim()
    if (!text || seen.has(text)) continue
    seen.add(text)
    out.push(text)
    if (out.length >= FIELD_HISTORY_MAX) break
  }
  return out
}

function emptySnapshot(): FieldHistorySnapshot {
  return { unitShorts: [], applicantUnits: [], contacts: [], phones: [] }
}

function readLocal(userId: string): FieldHistorySnapshot {
  if (!userId) return emptySnapshot()
  try {
    const raw = localStorage.getItem(storageKey(userId))
    if (!raw) return emptySnapshot()
    const parsed = JSON.parse(raw) as Partial<FieldHistorySnapshot> | null
    return {
      unitShorts: normalizeList(parsed?.unitShorts),
      applicantUnits: normalizeList(parsed?.applicantUnits),
      contacts: normalizeList(parsed?.contacts),
      phones: normalizeList(parsed?.phones),
    }
  } catch {
    return emptySnapshot()
  }
}

function writeLocal(userId: string, snapshot: FieldHistorySnapshot): void {
  if (!userId) return
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(snapshot))
  } catch {
    /* 隐私模式 / 配额不足时忽略，不影响填写 */
  }
}

/** 合并两份列表：优先保留优先列表里的顺序与值，再补充另一份去重后的值，截断到上限 */
function mergeLists(primary: string[], secondary: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of [...primary, ...secondary]) {
    const text = item.trim()
    if (!text || seen.has(text)) continue
    seen.add(text)
    out.push(text)
    if (out.length >= FIELD_HISTORY_MAX) break
  }
  return out
}

/**
 * 申请表单「申请单位 / 联系人 / 联系电话」历史填写记录（按当前登录用户）。
 *
 * 服务端按用户历史单据聚合为权威来源；本地缓存记录最近填写值，
 * 既兜底弱网 / 接口失败，也让刚保存或提交的内容立刻成为候选项。
 * 历史仅用于输入框模糊匹配提示，不作为必选或校验限制。
 */
export const useFieldHistoryStore = defineStore('fieldHistory', () => {
  const auth = useAuthStore()

  const unitShorts = ref<string[]>([])
  const applicantUnits = ref<string[]>([])
  const contacts = ref<string[]>([])
  const phones = ref<string[]>([])

  let currentUser = ''
  let loadedUser = ''
  let loadingPromise: Promise<void> | null = null

  function snapshot(): FieldHistorySnapshot {
    return {
      unitShorts: unitShorts.value,
      applicantUnits: applicantUnits.value,
      contacts: contacts.value,
      phones: phones.value,
    }
  }

  function reset(userId: string): void {
    currentUser = userId
    loadedUser = ''
    loadingPromise = null
    const local = readLocal(userId)
    unitShorts.value = local.unitShorts
    applicantUnits.value = local.applicantUnits
    contacts.value = local.contacts
    phones.value = local.phones
  }

  watch(
    () => auth.user?.id ?? '',
    (userId) => {
      reset(userId)
    },
    { immediate: true },
  )

  /** 拉取当前用户历史填写记录（同一用户一次页面生命周期只拉一次，可手动重拉） */
  function load(): Promise<void> {
    const userId = auth.user?.id ?? ''
    if (!userId) return Promise.resolve()
    if (loadedUser === userId && !loadingPromise) return Promise.resolve()
    if (loadingPromise) return loadingPromise
    const myUser = userId
    const local = readLocal(userId)
    loadingPromise = (async () => {
      try {
        const remote = await fetchApplicationFieldHistory()
        if (currentUser !== myUser) return
        // 本地最近填写的排前，再补服务端历史单据里的值
        unitShorts.value = mergeLists(local.unitShorts, normalizeList(remote.unitShorts))
        applicantUnits.value = mergeLists(local.applicantUnits, normalizeList(remote.applicantUnits))
        contacts.value = mergeLists(local.contacts, normalizeList(remote.contacts))
        phones.value = mergeLists(local.phones, normalizeList(remote.phones))
        writeLocal(myUser, snapshot())
      } catch {
        /* 接口失败时保留本地记录兜底，不影响手动填写 */
      } finally {
        if (currentUser === myUser) {
          loadedUser = myUser
          loadingPromise = null
        }
      }
    })()
    return loadingPromise
  }

  /** 保存 / 提交成功后记录本次填写的值（最新在前，去重截断） */
  function remember(values: FieldHistoryValues): void {
    const userId = auth.user?.id ?? ''
    if (!userId) return
    const push = (list: string[], value?: string): string[] => {
      const text = (value ?? '').trim()
      if (!text) return list
      return mergeLists([text], list)
    }
    unitShorts.value = push(unitShorts.value, values.unitShort)
    applicantUnits.value = push(applicantUnits.value, values.applicantUnit)
    contacts.value = push(contacts.value, values.contact)
    phones.value = push(phones.value, values.phone)
    writeLocal(userId, snapshot())
  }

  return { unitShorts, applicantUnits, contacts, phones, load, remember }
})
