import type { Role, UserProfile } from '@/types'

/**
 * 登录前的空白占位。
 *
 * 真实身份来自 `GET /api/auth/me`（登录响应里的 user），这里只保证页面在
 * 未登录或切换角色的瞬间不会取到 undefined。表单字段在登录后都会被真实值覆盖。
 */
export function blankProfile(role: Role): UserProfile {
  return {
    id: '',
    account: '',
    name: '',
    unit: '',
    phone: '',
    title:
      role === 'SUPER_ADMIN'
        ? '超级管理员'
        : role === 'MANAGER'
          ? '项目管理人员'
          : role === 'AREA_MANAGER'
            ? '片区经理'
            : '劳务分包人员',
    role,
  }
}

export function blankProfiles(): Record<Role, UserProfile> {
  return {
    LABOR: blankProfile('LABOR'),
    AREA_MANAGER: blankProfile('AREA_MANAGER'),
    MANAGER: blankProfile('MANAGER'),
    SUPER_ADMIN: blankProfile('SUPER_ADMIN'),
  }
}
