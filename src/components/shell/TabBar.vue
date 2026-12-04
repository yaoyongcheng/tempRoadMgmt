<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import AppIcon from '../ui/AppIcon.vue'

const props = defineProps<{ tab: 'home' | 'work' | 'map' | 'complaint' | 'mine' }>()
const auth = useAuthStore()
const route = useRoute()

interface TabItem {
  to: string
  id: 'home' | 'work' | 'map' | 'complaint' | 'mine'
  label: string
  icon: string
}

const items = computed<TabItem[]>(() => {
  if (auth.role === 'MANAGER') {
    return [
      { to: '/manager', id: 'work', label: '占道审批', icon: 'clipboard' },
      { to: '/map', id: 'map', label: '占道总图', icon: 'map' },
      { to: '/manager/complaints', id: 'complaint', label: '投诉处理', icon: 'speaker' },
      { to: '/mine', id: 'mine', label: '我的', icon: 'user' },
    ]
  }
  return [
    { to: '/labor', id: 'home', label: '占道申请', icon: 'doc' },
    { to: '/labor/complaints', id: 'complaint', label: '投诉', icon: 'speaker' },
    { to: '/mine', id: 'mine', label: '我的', icon: 'user' },
  ]
})

function active(id: TabItem['id']): boolean {
  return props.tab === id || route.meta.tab === id
}
</script>

<template>
  <nav class="tabbar" aria-label="主导航">
    <RouterLink
      v-for="item in items"
      :key="item.id"
      :to="item.to"
      :class="{ on: active(item.id) }"
      :aria-current="active(item.id) ? 'page' : undefined"
    >
      <AppIcon :name="item.icon" :size="22" />
      <span>{{ item.label }}</span>
    </RouterLink>
  </nav>
</template>
