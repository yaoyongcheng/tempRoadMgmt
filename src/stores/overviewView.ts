import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { MapViewState } from '@/components/map/types'
import { useAuthStore } from './auth'

/**
 * 占道总图的「现场」（从总图点气泡进详情 / 改单，再返回时要原样还原）。
 *
 * 路由跳转会把 OverviewView 整页卸载，返回时组件重新挂载：
 *   - 申请时段（`cycle`）原本每次都回到 earliestShiftDate()，用户选的周期丢了；
 *   - 地图缩放级别与中心位置存在 SiteMapView 内部的 `tf`，随组件一起销毁，
 *     回来一定是 1 倍全景、居中；
 *   - 筛选档（`focus`）同理回到「全部占道信息」。
 * 这里在卸载前把这三样存成一张快照，返回时按快照初始化，页面看起来就没动过。
 *
 * 与 stores/listView 同一套约定：
 *   - 存 sessionStorage，覆盖「在详情页刷新后点返回」；
 *   - 按账号隔离，换号不会看到上一个账号的现场；
 *   - 8 小时保鲜期（覆盖一个工作日），隔天再进来还是回到默认的「当前周期、全图」。
 */
export type FocusId = 'all' | 'conflict' | 'roads'
/** 班次筛选档：全天 / 早班（6–12）/ 中班（12–18）/ 晚班（18–6） */
export type ShiftId = 'all' | 'morning' | 'noon' | 'night'
export interface OverviewViewSnapshot {
  /** 申请时段的周期起点日（ISO，如 2026-12-11） */
  cycle: string
  /** 右上角筛选档 */
  focus: FocusId
  /** 申请时段下方的班次筛选；老快照没有这个字段，按「全天」处理 */
  shift?: ShiftId
  /** 地图缩放与平移；没操作过地图时为 null */
  view: MapViewState | null
  savedAt: number
  owner: string
}

const TTL_MS = 8 * 60 * 60 * 1000
const KEY = 'hz-occupy-overview-view-v1'

function readSnapshot(): OverviewViewSnapshot | null {
  try {
    const raw = sessionStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as OverviewViewSnapshot
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

export const useOverviewViewStore = defineStore('overviewView', () => {
  const auth = useAuthStore()
  const snapshot = ref<OverviewViewSnapshot | null>(readSnapshot())

  function owner(): string {
    return auth.user?.id ?? ''
  }

  /** 取现场：账号不符、结构不对、已过期都按「没有现场」处理 */
  function get(): OverviewViewSnapshot | null {
    const snap = snapshot.value
    if (!snap) return null
    if (snap.owner !== owner()) return null
    if (Date.now() - snap.savedAt > TTL_MS) return null
    if (typeof snap.cycle !== 'string' || !snap.cycle) return null
    return snap
  }

  function save(next: Omit<OverviewViewSnapshot, 'savedAt' | 'owner'>): void {
    snapshot.value = { ...next, savedAt: Date.now(), owner: owner() }
    try {
      sessionStorage.setItem(KEY, JSON.stringify(snapshot.value))
    } catch {
      /* 隐私模式禁用存储时忽略：退化为「本次运行内有效」 */
    }
  }

  function clear(): void {
    snapshot.value = null
    try {
      sessionStorage.removeItem(KEY)
    } catch {
      /* ignore */
    }
  }

  return { get, save, clear }
})
