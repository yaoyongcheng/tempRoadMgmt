/**
 * 底图道路「路带」宽度（图幅单位，与后端 MapProjector 的 viewBox 同一坐标系）。
 *
 * 后端画路是两层：深色描边（外圈）+ 浅色填充（内圈）。
 *   主路（宽 ≥ 7m）：外圈 4   / 内圈 3.2
 *   支路（宽 <  7m）：外圈 2.4 / 内圈 1.6
 * 外圈就是这条路在屏幕上实际占的宽度，也就是「绿色道路显示宽度」。
 *
 * 所有叠在路面上的东西——占道色块、选中高亮、冲突红虚线、PDF 里的高亮——
 * 线宽一律取 `roadBandWidth()`：正好盖住整条路带，不会宽出去压掉两侧底图
 * （建筑名、用地边界），也不会细到露出绿边。
 */
export const ROAD_BAND_MAIN = 4
export const ROAD_BAND_MINOR = 2.4

/** 7m 及以上的路按主路画（与底图后端的分类保持一致） */
export function isMainRoad(widthM: number | undefined | null): boolean {
  return (widthM ?? 0) >= 7
}

/** 路带完整宽度（含描边外圈）：页面高亮、PDF 高亮、分享图都用它 */
export function roadBandWidth(widthM: number | undefined | null): number {
  return isMainRoad(widthM) ? ROAD_BAND_MAIN : ROAD_BAND_MINOR
}

/**
 * 地图上车型图例符号相对绿色路带宽度的比例：
 * 视觉上略宽一点（1.2 倍），既贴着路带走又比绿道更醒目，页面点位与导出 PDF 共用同一口径。
 */
export const DEVICE_MARKER_SCALE = 1.2

/**
 * 点位符号外框（白色描边线）宽度相对符号半径的比例。
 * 只是给符号本身描一圈线，不加白色底圈；页面与导出 PDF 共用同一口径。
 * 0.18 的细描边既能和道路底色分开，又不会吃掉五角星等细长形状的彩色轮廓。
 */
export const DEVICE_MARKER_OUTLINE_RATIO = 0.18

/** 地图图例符号的外接宽度（图幅单位）：绿色路带宽度 × 1.2 */
export function deviceMarkerWidth(widthM: number | undefined | null): number {
  return roadBandWidth(widthM) * DEVICE_MARKER_SCALE
}
