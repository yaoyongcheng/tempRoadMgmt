import type { MapFeature, MapGeneratorOutput } from '@/types'
import { fetchSiteMap } from './service'

/**
 * 地图数据源：后端 `GET /api/map/site`
 *
 * 系统不绘制地图，只接入项目「地图生成器」的导出物：底图 SVG + 可交互要素。
 * 占道记录只保存道路要素 id + 起止里程，图纸更新后仍能挂回同一条路。
 */
export async function loadSiteMap(): Promise<MapGeneratorOutput> {
  const vo = await fetchSiteMap()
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
  }
}

export function featureById(map: MapGeneratorOutput, id: string): MapFeature | undefined {
  return map.features.find((feature) => feature.id === id)
}

export function roadFeatures(map: MapGeneratorOutput): MapFeature[] {
  return map.features.filter((feature) => feature.type === 'ROAD')
}
