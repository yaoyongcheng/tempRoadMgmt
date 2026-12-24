/**
 * 内嵌地图编辑器（工地数字地图管理云平台）的本地会话桥接。
 *
 * 编辑器把登录态存在自身域名的 localStorage（token / tokenExpiresAt / userInfo / permissions），
 * 管理台通过同源 /map-editor 代理提供编辑器页面，桥接页在跳转前先写入这几个键实现免登录。
 * 这四个键与本应用自己的 hz-occupy-* 键互不冲突；管理台退出登录时会一并清理。
 */
const EDITOR_SESSION_KEYS = ['token', 'tokenExpiresAt', 'userInfo', 'permissions'] as const

export interface EditorSession {
  token: string
  tokenExpiresAt: number
  userInfo: unknown
  permissions: string[]
}

/** 规范化跳转地址：只允许落在同源 /map-editor/ 下，避免开放重定向。 */
export function resolveEditorEntry(entry?: string | null): string {
  const value = (entry ?? '').trim()
  if (value.startsWith('/map-editor/') && !value.includes('..') && !value.includes('//')) {
    return value
  }
  return '/map-editor/map-locator'
}

/** 写入编辑器本地会话；localStorage 不可用时会抛出异常，由调用方提示。 */
export function saveEditorSession(session: EditorSession): void {
  if (!session.token) throw new Error('编辑器会话无效')
  localStorage.setItem('token', session.token)
  localStorage.setItem('tokenExpiresAt', String(session.tokenExpiresAt || 0))
  localStorage.setItem('userInfo', JSON.stringify(session.userInfo ?? null))
  localStorage.setItem('permissions', JSON.stringify(session.permissions ?? []))
}

/** 清理编辑器本地会话（管理台退出登录时调用）。 */
export function clearEditorSession(): void {
  for (const key of EDITOR_SESSION_KEYS) {
    try {
      localStorage.removeItem(key)
    } catch {
      /* 隐私模式下忽略 */
    }
  }
}
