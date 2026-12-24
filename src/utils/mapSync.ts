/**
 * 地图同步通知：管理台「立即更新地图」后，版本探测发现快照变化，
 * 重新加载 map / meta store 并广播事件，页面据此立即刷新自身数据（如实时地图的占道点位）。
 */
export const MAP_UPDATED_EVENT = 'occupy-map-updated'

export interface MapUpdatedDetail {
  updatedAt: string
}

export function notifyMapUpdated(updatedAt: string): void {
  window.dispatchEvent(new CustomEvent<MapUpdatedDetail>(MAP_UPDATED_EVENT, { detail: { updatedAt } }))
}

/** 监听地图更新，返回取消监听函数 */
export function onMapUpdated(handler: (updatedAt: string) => void): () => void {
  const listener = (event: Event): void => {
    const detail = (event as CustomEvent<MapUpdatedDetail>).detail
    handler(detail?.updatedAt || '')
  }
  window.addEventListener(MAP_UPDATED_EVENT, listener)
  return () => window.removeEventListener(MAP_UPDATED_EVENT, listener)
}
