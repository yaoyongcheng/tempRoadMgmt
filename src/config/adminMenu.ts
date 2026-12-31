/**
 * 管理台左侧导航配置。
 *
 * 按业务域分组展示，路由、权限与各页面逻辑保持不变：
 * - 账号与权限：管理台基础访问控制（账号、角色权限）；
 * - 地图与片区：地图资源、图例样式与道路片区划分；
 * - 审批流程：占道申请流程节点及状态流转配置。
 */
export type AdminNavId = 'accounts' | 'permissions' | 'maps' | 'legends' | 'districts' | 'flow'

export interface AdminNavItem {
  id: AdminNavId
  to: string
  label: string
  icon: string
  /** 悬浮提示：说明菜单用途，帮助快速定位 */
  description: string
}

export interface AdminNavGroup {
  id: string
  label: string
  items: AdminNavItem[]
}

export const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  {
    id: 'access',
    label: '账号与权限',
    items: [
      {
        id: 'accounts',
        to: '/admin/accounts',
        label: '账号管理',
        icon: 'user',
        description: '维护平台登录账号，支持查询、新增、启停与删除',
      },
      {
        id: 'permissions',
        to: '/admin/permissions',
        label: '权限管理',
        icon: 'shield',
        description: '配置内置与自定义角色的权限，以及账号额外授权',
      },
    ],
  },
  {
    id: 'geo',
    label: '地图与片区',
    items: [
      {
        id: 'maps',
        to: '/admin/maps',
        label: '地图管理',
        icon: 'map',
        description: '查看地图版本与更新状态，同步最新地图资源',
      },
      {
        id: 'legends',
        to: '/admin/legends',
        label: '图例管理',
        icon: 'legend',
        description: '维护移动端总图、实时地图与详情展示的图例名称、颜色、形状及绑定车型',
      },
      {
        id: 'districts',
        to: '/admin/districts',
        label: '划片区管理',
        icon: 'location',
        description: '在地图上划分道路片区并绑定片区经理账号',
      },
    ],
  },
  {
    id: 'process',
    label: '审批流程',
    items: [
      {
        id: 'flow',
        to: '/admin/flow',
        label: '流程节点管理',
        icon: 'clipboard',
        description: '维护申请流程节点、审批状态配置与流转顺序',
      },
    ],
  },
]

/** 按项目配置过滤管理台菜单：disabledModules 命中的模块不展示入口 */
export function visibleAdminNavGroups(isDisabled: (id: AdminNavId) => boolean): AdminNavGroup[] {
  return ADMIN_NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => !isDisabled(item.id)),
  })).filter((group) => group.items.length > 0)
}

/** 当前项目允许访问的第一个管理台页面（用于禁用模块或被切换项目时回退） */
export function firstAdminNavPath(isDisabled: (id: AdminNavId) => boolean): string {
  const groups = visibleAdminNavGroups(isDisabled)
  return groups[0]?.items[0]?.to ?? '/admin/accounts'
}
