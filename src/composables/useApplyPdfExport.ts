import { ref, type Ref } from 'vue'
import type { Application } from '@/types'
import { useMapStore } from '@/stores/map'
import { useUiStore } from '@/stores/ui'
import { buildApplyPdf } from '@/utils/exportApplyPdf'
import { openPdfPreview } from '@/composables/usePdfPreview'

/**
 * 「导出PDF」——申请详情（劳务端）与审批详情（管理端）共用的一份导出。
 *
 * 导出内容只看单据本身（地图底图 + 路段 + 占道信息 + 申请内容 + 审批记录），
 * 与「谁在看」无关，所以两端必须完全一致：同一套数据、同一个文件名
 * （`<单号>-临时占道申请表.pdf`）、同样的「导出中」禁用态与失败提示。
 * 抽成 composable 而不是各写一份，是为了以后只改一处、两端不会走偏。
 *
 * 生成后交给全局 PDF 预览层（components/shell/PdfPreviewOverlay.vue）：
 * 右上角「打印」调起手机系统打印（AirPrint / 系统打印服务）；底部的「导出 PDF」
 * 仍调用原来的 deliverPdf（安全上下文走系统分享，可发微信；HTTP 下下载文件），
 * 原有导出 PDF 文件的能力完整保留。
 * 失败时只 toast、不抛错：导出属于增强能力，不能影响详情页本身的浏览与审批操作。
 */
export interface ApplyPdfExportOptions {
  /**
   * 是否在表单里展示「申请单位」；地图气泡始终带申请单位（四字别名）。
   * 劳务端传 false（只看自己提交的单），管理端不传（保持默认 true）。
   */
  showUnit?: boolean
}

export function useApplyPdfExport(app: Ref<Application | undefined>, options: ApplyPdfExportOptions = {}) {
  const map = useMapStore()
  const ui = useUiStore()
  const exporting = ref(false)

  async function onExport(): Promise<void> {
    const item = app.value
    if (!item || exporting.value) return
    exporting.value = true
    try {
      const built = await buildApplyPdf(
        item,
        {
          baseContent: map.baseContent,
          viewBox: map.viewBox,
          features: map.features,
          labels: map.labels,
          roadLabels: map.roadLabels,
        },
        { showUnit: options.showUnit !== false },
      )
      // 预览层里右上角「打印」、底部「导出 PDF（保存 / 分享）」保留原 deliverPdf 能力
      openPdfPreview(built)
    } catch (error) {
      console.error('[apply-detail] 导出 PDF 失败', error)
      ui.toast('导出失败，请重试')
    } finally {
      exporting.value = false
    }
  }

  return { exporting, onExport }
}
