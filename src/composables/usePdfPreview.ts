import { shallowRef, type ShallowRef } from 'vue'
import type { BuiltPdf } from '@/utils/exportApplyPdf'

/**
 * 「导出 PDF」后的全屏预览状态（全局单例）。
 *
 * 预览层挂在 App.vue 的 #app-frame 里，详情页与占道总图只负责生成 BuiltPdf 再 open，
 * 不各自维护弹层；退出预览 / 切换账号都不会留下上一份 PDF。
 * 用 shallowRef 是因为 dataUrl 可能有一两 MB，不需要也不会被 Vue 深度代理。
 */
const current = shallowRef<BuiltPdf | null>(null)

export function openPdfPreview(doc: BuiltPdf): void {
  current.value = doc
}

export function closePdfPreview(): void {
  current.value = null
}

export function usePdfPreview(): { current: ShallowRef<BuiltPdf | null> } {
  return { current }
}
