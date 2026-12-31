/**
 * 统一请求层
 *
 * 约定：
 * - 默认走同源 `/api`，由 Vite dev / preview 代理到后端（手机用局域网 IP 访问前端也不会有跨域问题）；
 *   如果部署到独立网关，用 `VITE_API_BASE=http://ip:8080/api` 覆盖。
 * - 后端统一外壳 { code, message, data }，code !== 'OK' 一律抛 ApiError，页面只需展示 message。
 * - 访问令牌过期时自动用刷新令牌换一次再重试；刷新失败清空登录态并通知外层回登录页。
 */

const TOKEN_KEY = 'hz-occupy-token-v1'
const ADMIN_TOKEN_KEY = 'hz-occupy-admin-token-v1'

/** 当前项目标识按会话作用域分别保存：管理台与移动端可各自停留在不同项目 */
const PROJECT_KEY: Record<SessionScope, string> = {
  biz: 'hz-occupy-project-biz-v1',
  admin: 'hz-occupy-project-admin-v1',
}

/**
 * 会话作用域：
 * - biz：移动端业务账号（内部审批 / 劳务分包）
 * - admin：管理台超级管理员
 * 两者在同一个源下各存一套令牌，互不覆盖：
 * 电脑上登录管理台后，同一个浏览器再打开移动端仍是业务会话（或未登录的登录页），不会被踢回管理台。
 */
export type SessionScope = 'biz' | 'admin'

let scope: SessionScope = 'biz'

function readProjectCode(s: SessionScope): string {
  try {
    return localStorage.getItem(PROJECT_KEY[s])?.trim() || ''
  } catch {
    return ''
  }
}

const projectCodes: Record<SessionScope, string> = {
  biz: readProjectCode('biz'),
  admin: readProjectCode('admin'),
}

/** 读取指定作用域当前项目标识；未切换时为空，由后端按默认项目处理 */
export function projectCodeOf(s: SessionScope = scope): string {
  return projectCodes[s] || ''
}

/** 设置指定作用域当前项目标识（项目切换入口调用） */
export function setProjectCode(code: string, s: SessionScope = scope): void {
  const value = code.trim()
  projectCodes[s] = value
  try {
    if (value) localStorage.setItem(PROJECT_KEY[s], value)
    else localStorage.removeItem(PROJECT_KEY[s])
  } catch {
    /* 隐私模式下写不进去也不影响本次会话 */
  }
}

function tokenKey(s: SessionScope): string {
  return s === 'admin' ? ADMIN_TOKEN_KEY : TOKEN_KEY
}

interface StoredTokens {
  accessToken: string
  refreshToken: string
  /** 毫秒时间戳；提前 30 秒视为过期，避免边界请求失败 */
  expiresAt: number
}

export class ApiError extends Error {
  readonly code: string
  readonly status: number
  readonly data: unknown

  constructor(message: string, code = 'NETWORK_ERROR', status = 0, data: unknown = null) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.data = data
  }
}

interface Envelope<T> {
  code: string
  message: string
  data: T
}

const RAW_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.trim()
/** 同源代理路径；末尾不留斜杠 */
export const API_BASE = (RAW_BASE && RAW_BASE.length ? RAW_BASE : '/api').replace(/\/+$/, '')

function readTokens(s: SessionScope): StoredTokens | null {
  try {
    const raw = localStorage.getItem(tokenKey(s))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredTokens>
    if (!parsed.accessToken || !parsed.refreshToken) return null
    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      expiresAt: Number(parsed.expiresAt) || 0,
    }
  } catch {
    return null
  }
}

let tokens: StoredTokens | null = readTokens(scope)

/** 当前会话作用域 */
export function currentScope(): SessionScope {
  return scope
}

/**
 * 切换会话作用域（由路由守卫在进入管理台 / 移动端页面前调用）。
 * 切换后内存中的令牌换成该作用域自己保存的那一套，后续请求、刷新、退出都只影响当前作用域。
 */
export function setSessionScope(next: SessionScope): void {
  if (next === scope) return
  scope = next
  tokens = readTokens(scope)
}

export function hasToken(): boolean {
  return Boolean(tokens?.accessToken)
}

/**
 * 直接给 fetch 用的鉴权头。
 * <p>图片这类二进制资源不走 JSON 信封，但同样要带令牌，用 {@link request} 取不了。
 */
export function authHeader(): Record<string, string> {
  const headers: Record<string, string> = {}
  if (tokens?.accessToken) headers.Authorization = `Bearer ${tokens.accessToken}`
  if (projectCodes[scope]) headers['X-Project-Code'] = projectCodes[scope]
  return headers
}

export function setTokens(input: { accessToken: string; refreshToken: string; expiresIn: number }): void {
  tokens = {
    accessToken: input.accessToken,
    refreshToken: input.refreshToken,
    expiresAt: Date.now() + Math.max(30, input.expiresIn) * 1000 - 30_000,
  }
  try {
    localStorage.setItem(tokenKey(scope), JSON.stringify(tokens))
  } catch {
    /* 隐私模式下写不进去也不影响本次会话 */
  }
}

export function clearTokens(): void {
  tokens = null
  try {
    localStorage.removeItem(tokenKey(scope))
  } catch {
    /* ignore */
  }
}

let unauthorizedHandler: (() => void) | null = null

/** 由 main.ts 注入：清空登录态并回登录页 */
export function setUnauthorizedHandler(handler: () => void): void {
  unauthorizedHandler = handler
}

function notifyUnauthorized(): void {
  clearTokens()
  unauthorizedHandler?.()
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  body?: unknown
  query?: Record<string, string | number | boolean | undefined | null | string[]>
  /** 是否带令牌，默认 true */
  auth?: boolean
  /** 令牌失效时是否尝试刷新，默认 true */
  retry?: boolean
  timeout?: number
}

function buildQuery(query: RequestOptions['query']): string {
  if (!query) return ''
  const parts: string[] = []
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      if (!value.length) continue
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(value.join(','))}`)
      continue
    }
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
  }
  return parts.length ? `?${parts.join('&')}` : ''
}

let refreshing: Promise<boolean> | null = null

/** 刷新令牌：并发请求只发一次，其余等待同一个结果 */
async function refreshTokens(): Promise<boolean> {
  if (!tokens?.refreshToken) return false
  if (refreshing) return refreshing
  const token = tokens.refreshToken
  refreshing = (async () => {
    try {
      const result = await request<{ accessToken: string; refreshToken: string; expiresIn: number }>(
        '/auth/refresh',
        { method: 'POST', body: { refreshToken: token }, auth: false, retry: false },
      )
      setTokens(result)
      return true
    } catch {
      return false
    } finally {
      refreshing = null
    }
  })()
  return refreshing
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, query, auth = true, retry = true, timeout = 20_000 } = options
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeout)

  const headers: Record<string, string> = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (auth && tokens?.accessToken) headers.Authorization = `Bearer ${tokens.accessToken}`
  if (projectCodes[scope]) headers['X-Project-Code'] = projectCodes[scope]

  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}${buildQuery(query)}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    })
  } catch (error) {
    window.clearTimeout(timer)
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('请求超时，请检查网络后重试', 'TIMEOUT')
    }
    throw new ApiError('无法连接服务器，请检查网络或稍后重试', 'NETWORK_ERROR')
  } finally {
    window.clearTimeout(timer)
  }

  const text = await response.text()
  let payload: Envelope<T> | null = null
  try {
    payload = text ? (JSON.parse(text) as Envelope<T>) : null
  } catch {
    payload = null
  }

  if (response.status === 401 && auth && retry) {
    const renewed = await refreshTokens()
    if (renewed) return request<T>(path, { ...options, retry: false })
    notifyUnauthorized()
    throw new ApiError(payload?.message || '登录已过期，请重新登录', 'UNAUTHORIZED', 401, payload?.data)
  }

  if (!response.ok || !payload || payload.code !== 'OK') {
    if (response.status === 401 && auth) notifyUnauthorized()
    const message = payload?.message || `请求失败（${response.status}）`
    throw new ApiError(message, payload?.code || 'HTTP_ERROR', response.status, payload?.data)
  }

  return payload.data
}

/** 从 400 校验错误里取第一条字段提示 */
export function firstFieldError(error: unknown): string | null {
  if (!(error instanceof ApiError) || !Array.isArray(error.data)) return null
  const first = error.data[0] as { message?: string } | undefined
  return first?.message || null
}
