import type { RoadTone } from '@/types'

/** 地图上的里程着色段 */
export interface MapSlice {
  featureId: string
  startM: number
  endM: number
  color: string
  dash?: string
}

export interface BubbleLine {
  unit: string
  vehicles: string[]
  occupy: string
  time: string
  detail: string
}

/** 总图上的占道气泡（一个路段可能有多单，纵向排开） */
export interface MapBubble {
  featureId: string
  lines: BubbleLine[]
  tone: RoadTone
}

/**
 * 地图视图（缩放级别 + 平移像素），与 SiteMapView 内部的 `tf` 同构。
 * 占道总图用它把「离开前的地图样子」存进现场、返回时还原。
 */
export interface MapViewState {
  x: number
  y: number
  s: number
}
