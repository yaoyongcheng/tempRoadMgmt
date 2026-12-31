<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useProjectStore } from '@/stores/project'
import AppIcon from '../ui/AppIcon.vue'

const props = defineProps<{ tab: 'home' | 'work' | 'map' | 'live' | 'mine' }>()
const auth = useAuthStore()
const project = useProjectStore()
const route = useRoute()
const router = useRouter()

interface TabItem {
  to: string
  id: 'home' | 'work' | 'map' | 'live' | 'mine'
  label: string
  icon: string
}

const items = computed<TabItem[]>(() => {
  // 片区经理与场保部共用同一条底栏：审批 / 实时地图 / 占道总图 / 我的。
  // 两个角色在这两页上同权查看（后端 /api/map/live、/api/map/overview 对两者都开放），
  // 页内属于场保部的写操作由页面自身按 auth.isManager 收口。
  const all: TabItem[] = auth.isApprover
    ? [
        { to: '/manager', id: 'work', label: '占道审批', icon: 'clipboard' },
        { to: '/manager/live', id: 'live', label: '实时地图', icon: 'location' },
        { to: '/map', id: 'map', label: '占道总图', icon: 'map' },
        { to: '/mine', id: 'mine', label: '我的', icon: 'user' },
      ]
    : [
        { to: '/labor', id: 'home', label: '占道申请', icon: 'doc' },
        { to: '/labor/live', id: 'live', label: '实时地图', icon: 'location' },
        { to: '/map', id: 'map', label: '占道总图', icon: 'map' },
        { to: '/mine', id: 'mine', label: '我的', icon: 'user' },
      ]
  // 按当前项目的功能入口配置隐藏被禁用模块（我的页始终保留，避免无路可走）
  return all.filter((item) => item.id === 'mine' || !project.isModuleDisabled(item.id, 'biz'))
})

/**
 * 高亮项以路由为准，props.tab 只作兜底。
 *
 * 底栏是每个一级页各自渲染一条（详情页没有底栏），选中项必须只有一个来源，
 * 否则同一条底栏在不同页面上可能算出不同结果。读 route.meta.tab 之后，
 * 深链直开、刷新恢复、从详情返回都是同一套判断，不需要各处对齐 props。
 *
 * 注意：切 tab 的那 160ms 里，旧页那条仍停留在旧选中项 —— 退场组件在淡出时
 * 已经卸载，路由对它来说是冻结的，改不动。这一段由 app.css 的
 * `.route-tab-leave-active .tabbar` 处理：把旧底栏瞬时隐藏，屏上只留新页那条。
 */
const current = computed<TabItem['id']>(() => (route.meta.tab as TabItem['id'] | undefined) ?? props.tab)

function active(id: TabItem['id']): boolean {
  return current.value === id
}

/**
 * 已经在当前 tab 上就不再压一条历史。
 *
 * 重复导航虽然不会重挂页面，但会完整重跑一遍全局守卫（含令牌校验与
 * 字典/地图预热），在弱网下是白白多出来的一次等待；历史里也会多一条
 * 指向同一地址的记录，浏览器后退时表现为「点了没反应」。
 */
function go(item: TabItem): void {
  if (active(item.id)) return
  void router.push(item.to)
}
</script>

<template>
  <nav class="tabbar" aria-label="主导航">
    <a
      v-for="item in items"
      :key="item.id"
      :href="`#${item.to}`"
      :class="{ on: active(item.id) }"
      :aria-current="active(item.id) ? 'page' : undefined"
      @click.prevent="go(item)"
    >
      <AppIcon :name="item.icon" :size="22" />
      <span>{{ item.label }}</span>
    </a>
  </nav>
</template>
