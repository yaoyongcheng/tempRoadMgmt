<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import type { AdminNavId } from '@/config/adminMenu'
import AdminLayout from '@/components/admin/AdminLayout.vue'

/**
 * 管理台共享外壳路由。
 *
 * 左侧导航与顶栏只挂载一次，二级页面切换时只替换右侧内容区，
 * 避免每个页面重复渲染整张外壳导致的闪动与侧栏跳动。
 * 各页面的顶栏操作按钮通过 Teleport 投递到 #admin-header-actions。
 */
const route = useRoute()
const active = computed<AdminNavId>(() => route.meta.adminNav ?? 'accounts')
const title = computed(() => route.meta.title ?? '')
const subtitle = computed(() => route.meta.adminSubtitle ?? '')
</script>

<template>
  <AdminLayout :active="active" :title="title" :subtitle="subtitle">
    <template #actions>
      <div id="admin-header-actions" class="admin-header-actions-slot"></div>
    </template>
    <RouterView v-slot="{ Component, route: current }">
      <Transition name="admin-page" mode="out-in">
        <div :key="current.path" class="admin-page">
          <component :is="Component" />
        </div>
      </Transition>
    </RouterView>
  </AdminLayout>
</template>
