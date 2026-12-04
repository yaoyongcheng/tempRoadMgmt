/**
 * 校验失败时定位字段：滚到视野中间 + 短暂高亮。
 *
 * 表单行在模板里标了 data-field（与 utils/form.ts 的 FormField 对应），
 * 同一个字段可能有多处（如开始/结束时间都算 time），全部一起高亮。
 */
const FLASH_MS = 1500

export function focusField(field: string): void {
  const list = Array.from(document.querySelectorAll<HTMLElement>(`[data-field="${field}"]`))
  if (!list.length) return

  const first = list[0]
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  first.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' })

  for (const el of list) {
    el.classList.remove('field-flash')
    // 连续两次报同一个错时重启动画
    void el.offsetWidth
    el.classList.add('field-flash')
    window.setTimeout(() => el.classList.remove('field-flash'), FLASH_MS)
  }
}
