import { ApiError, firstFieldError } from '@/api/http'

/** 管理台公用的小工具：错误提示、时间与字节格式化、角色标签样式 */

/** 优先取后端 400 校验错误里的第一条字段提示，其次 ApiError.message，最后兜底文案 */
export function adminErrorText(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return firstFieldError(error) ?? error.message
  if (error instanceof Error && error.message) return error.message
  return fallback
}

/** 后端 LocalDateTime（2026-12-21T17:38:49）→ 2026-12-21 17:38:49 */
export function displayAdminTime(value?: string | null): string {
  if (!value) return '—'
  return value.replace('T', ' ').slice(0, 19)
}

export function formatAdminBytes(value?: number | null): string {
  if (value === null || value === undefined) return '—'
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

export function adminRoleTagClass(role: string): string {
  switch (role) {
    case 'LABOR':
      return 'blue'
    case 'AREA_MANAGER':
      return 'purple'
    case 'MANAGER':
      return 'green'
    case 'SUPER_ADMIN':
      return 'red'
  }
  return 'gray'
}
