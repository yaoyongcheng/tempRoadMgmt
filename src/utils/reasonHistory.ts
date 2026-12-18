/**
 * 申请原因历史（前端本地缓存 / 旧数据迁移）
 *
 * 权威数据已迁到服务端 `user_reason_history` 表，按用户保存最近 5 条；
 * 这里只负责：
 * - 缓存最近一次服务端返回的结果，接口失败时兜底展示；
 * - 读取升级前存在 localStorage 里的旧记录，首次加载时合并上传到服务端；
 * - 与旧的按用户隔离的 key 保持兼容。
 */

const KEY_PREFIX = 'hz-occupy-reason-history-v1'

export const MAX_REASON_HISTORY = 5

function storageKey(userId: string): string {
  return `${KEY_PREFIX}:${userId}`
}

function normalizeText(value: string): string {
  return value.trim()
}

/** 清洗原因列表：去空白、去重、最多保留 5 条，保持原有先后顺序 */
export function normalizeReasonHistory(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    let text = ''
    if (typeof item === 'string') {
      text = normalizeText(item)
    } else if (item && typeof item === 'object') {
      const record = item as { text?: unknown }
      if (typeof record.text === 'string') text = normalizeText(record.text)
    }
    if (!text || seen.has(text)) continue
    seen.add(text)
    out.push(text)
    if (out.length >= MAX_REASON_HISTORY) break
  }
  return out
}

/** 读取本地缓存（兼容旧格式：字符串数组或 { text, usedAt } 数组，均按最新在前） */
export function readLocalReasonHistory(userId?: string): string[] {
  if (!userId) return []
  try {
    const raw = localStorage.getItem(storageKey(userId))
    if (!raw) return []
    return normalizeReasonHistory(JSON.parse(raw))
  } catch {
    return []
  }
}

export function writeLocalReasonHistory(userId: string, items: string[]): void {
  if (!userId) return
  try {
    const normalized = normalizeReasonHistory(items)
    if (normalized.length) localStorage.setItem(storageKey(userId), JSON.stringify(normalized))
    else localStorage.removeItem(storageKey(userId))
  } catch {
    /* 隐私模式 / 配额不足时忽略，不影响页面使用 */
  }
}

/** 供页面监听跨标签页同步时比对 storage key */
export function reasonHistoryStorageKey(userId?: string): string {
  return userId ? storageKey(userId) : ''
}
