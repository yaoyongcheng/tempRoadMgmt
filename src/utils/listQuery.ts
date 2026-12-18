import type { ListParams } from '@/api/service'

/**
 * 列表「查询口径」的指纹：把参与后端查询的条件规范成一个稳定的字符串。
 *
 * 为什么需要它：搜索框是防抖的，用户改完关键字到重查返回之间有一段时间窗。
 * 这段时间里列表里装的还是上一次条件的数据（`listParams` / `listPage` 都还没变），
 * 如果此时触底续页，就会把旧关键字的下一页并进新关键字的列表，出现
 * 「搜索词之外的单据」。页面用当前条件算一个指纹，与列表真正生效的指纹比对，
 * 不一致就不许续页，等重查把口径切过去。
 */
export function queryKey(params: ListParams): string {
  const statuses = (params.status ?? []).map((item) => String(item)).sort()
  return JSON.stringify([
    params.scope ?? '',
    statuses,
    (params.keyword ?? '').trim().toLowerCase(),
    params.occupyType ?? '',
    params.date ?? '',
    params.dateScope ?? '',
    params.sort ?? '',
    params.excludeExpiredPending ? '1' : '',
  ])
}
