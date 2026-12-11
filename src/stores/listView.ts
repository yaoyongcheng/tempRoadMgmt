import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useAuthStore } from './auth'

/**
 * 列表现场（进入详情前的滚动位置与筛选状态）。
 *
 * 列表页 → 详情页是路由跳转，列表组件会被卸载；返回时组件重新挂载，
 * 天然会「回到顶部 + 筛选清零」。这里把进详情那一刻的现场存下来，
 * 返回时按单据锚点还原：
 *
 * - `tab` / `keyword`：筛选与搜索条件；
 * - `anchorId`：被点击那一单的 id，返回后要能滚回它并高亮一下；
 * - `anchorOffset`：那一单顶边相对滚动容器可视区顶边的距离。只存 scrollTop 不够，
 *   列表刷新过（审批完一单会整体重载）时卡片高度可能变、前面的单据也可能增减，
 *   按「锚点相对视口的位置」还原才不会偏。
 *
 * 存到 sessionStorage，是为了覆盖「在详情页刷新后点返回」——那时内存已清空，
 * 只有会话存储还在。按账号隔离，换号后退回默认列表，不会看到别人的现场。
 */
export type ListId = 'manager-workbench' | 'labor-home'

export interface ListViewSnapshot {
  tab: string
  keyword: string
  anchorId: string
  anchorOffset: number
  scrollTop: number
  savedAt: number
  owner: string
}

/** 现场保鲜期：超过这个时长就不还原了，避免隔很久进来还停在上次的位置 */
const TTL_MS = 30 * 60 * 1000
const KEY = 'hz-occupy-list-view-v1'

function readAll(): Record<string, ListViewSnapshot> {
  try {
    const raw = sessionStorage.getItem(KEY)
    const parsed = raw ? (JSON.parse(raw) as Record<string, ListViewSnapshot>) : {}
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export const useListViewStore = defineStore('listView', () => {
  const auth = useAuthStore()
  const all = ref<Record<string, ListViewSnapshot>>(readAll())

  function owner(): string {
    return auth.user?.id ?? ''
  }

  function persist(): void {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(all.value))
    } catch {
      /* 隐私模式禁用存储时忽略：退化为「本次运行内有效」 */
    }
  }

  /** 取某列表的现场；账号不符或已过期都按「没有现场」处理 */
  function get(id: ListId): ListViewSnapshot | null {
    const snap = all.value[id]
    if (!snap) return null
    if (snap.owner !== owner()) return null
    if (Date.now() - snap.savedAt > TTL_MS) return null
    return snap
  }

  function save(id: ListId, snap: Omit<ListViewSnapshot, 'savedAt' | 'owner'>): void {
    all.value = { ...all.value, [id]: { ...snap, savedAt: Date.now(), owner: owner() } }
    persist()
  }

  function clear(id?: ListId): void {
    if (id) {
      const next = { ...all.value }
      delete next[id]
      all.value = next
    } else {
      all.value = {}
    }
    persist()
  }

  return { get, save, clear }
})
