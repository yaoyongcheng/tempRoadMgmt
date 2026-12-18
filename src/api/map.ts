import type { MapFeature, MapGeneratorOutput } from '@/types'
import { API_BASE, ApiError, authHeader, request } from './http'
import { fetchSiteMap } from './service'
import type { MapSnapshotVO, SiteMapVO } from './vo'

/** 接口返回的地图快照 → 前端地图 store 结构（单查与首屏批量接口共用） */
export function toMapOutput(vo: SiteMapVO): MapGeneratorOutput {
  return {
    version: vo.version,
    generator: vo.generator,
    projectName: vo.projectName,
    updatedAt: vo.updatedAt,
    base: {
      kind: 'svg',
      viewBox: vo.base.viewBox,
      content: vo.base.content,
    },
    features: vo.features as MapFeature[],
    labels: vo.labels ?? [],
  }
}

/**
 * 地图数据源：后端 `GET /api/map/site`
 *
 * 系统不绘制地图，只接入项目「地图生成器」的导出物：底图 SVG + 可交互要素。
 * 占道记录只保存道路要素 id + 起止里程，图纸更新后仍能挂回同一条路。
 */
export async function loadSiteMap(): Promise<MapGeneratorOutput> {
  return toMapOutput(await fetchSiteMap())
}

export function featureById(map: MapGeneratorOutput, id: string): MapFeature | undefined {
  return map.features.find((feature) => feature.id === id)
}

export function roadFeatures(map: MapGeneratorOutput): MapFeature[] {
  return map.features.filter((feature) => feature.type === 'ROAD')
}

/**
 * 源系统地图预览截图（后端从快照表里读出来的 PNG）。
 * <p>返回 objectURL，调用方负责在关闭时 revoke。
 */
export async function loadMapPicture(cacheKey = ''): Promise<string> {
  const query = cacheKey ? `?v=${encodeURIComponent(cacheKey)}` : ''
  // 源系统会原地覆盖同一张预览图（picture id 不变、文件名按截图时间变），
  // 必须禁用 HTTP 缓存，否则重新同步后拿到的还是上一次的截图
  const response = await fetch(`${API_BASE}/map/picture${query}`, {
    headers: { ...authHeader() },
    cache: 'no-store',
  })
  if (!response.ok) {
    throw new ApiError(
      response.status === 404 ? '还没有同步源系统地图预览图' : '预览图加载失败',
      'HTTP_ERROR',
      response.status,
    )
  }
  const blob = await response.blob()
  return URL.createObjectURL(blob)
}

/**
 * 让后端从源系统重新完整拉一次地图资源并写库（版本元数据、矢量、预览图）。
 * <p>仅项目管理人员可用，一次约 1–3 秒。
 */
export async function syncMapSnapshot(): Promise<MapSnapshotVO> {
  return request<MapSnapshotVO>('/map/snapshot/sync', { method: 'POST', timeout: 120_000 })
}

/** 当前快照概要：版本、要素数量、同步时间、预览图名，用来在弹层里标明「这份图是什么时候同步的」。 */
export async function loadMapSnapshot(): Promise<MapSnapshotVO> {
  return request<MapSnapshotVO>('/map/snapshot')
}
