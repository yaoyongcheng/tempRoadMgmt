<script setup lang="ts">
import { computed, reactive, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ADMIN_NAV_GROUPS, type AdminNavGroup, type AdminNavId } from '@/config/adminMenu'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { clearEditorSession } from '@/utils/mapEditor'
import AppIcon from '@/components/ui/AppIcon.vue'

/**
 * 管理员桌面管理台外壳：左侧深色导航 + 右侧主内容区。
 *
 * 与移动端 AppShell 分开：管理台页面不带底部标签栏，在桌面宽屏下铺满浏览器窗口
 * （App.vue 按 route.meta.admin 给 .viewport / .app 加 is-admin 类覆盖手机壳宽度）。
 */
const props = withDefaults(
  defineProps<{
    active: AdminNavId
    title: string
    subtitle?: string
  }>(),
  { subtitle: '' },
)

// 两级菜单：一级为业务分组（可折叠），二级为具体页面；默认全部展开，进入某页面时自动展开所属分组。
const expandedGroups = reactive<Record<string, boolean>>(
  Object.fromEntries(ADMIN_NAV_GROUPS.map((group) => [group.id, true])),
)

function isGroupActive(group: AdminNavGroup): boolean {
  return group.items.some((item) => item.id === props.active)
}

function isGroupExpanded(groupId: string): boolean {
  return expandedGroups[groupId] !== false
}

function toggleGroup(groupId: string): void {
  expandedGroups[groupId] = !isGroupExpanded(groupId)
}

watch(
  () => props.active,
  (active) => {
    const group = ADMIN_NAV_GROUPS.find((item) => item.items.some((child) => child.id === active))
    if (group) expandedGroups[group.id] = true
  },
  { immediate: true },
)

const auth = useAuthStore()
const ui = useUiStore()
const router = useRouter()

const avatarText = computed(() => (auth.profile.name || '管').slice(0, 1))
const roleLabel = computed(() => {
  switch (auth.role) {
    case 'MANAGER':
      return '场保部管理员'
    case 'SUPER_ADMIN':
      return '超级管理员'
    case 'AREA_MANAGER':
      return '片区经理'
    case 'LABOR':
      return '劳务分包'
  }
  return '管理员'
})

async function logout(): Promise<void> {
  await auth.logout()
  // 管理台退出时一并清掉内嵌地图编辑器的本地会话，避免共用电脑上免登录进入编辑器
  clearEditorSession()
  ui.toast('已退出登录')
  // 管理台有独立登录页：退出后回到 /admin/login，不再经过移动端业务登录页
  void router.replace('/admin/login')
}

</script>

<template>
  <div class="admin-shell">
    <aside class="admin-side">
      <div class="admin-brand">
        <span class="admin-brand-mark"><AppIcon name="shield" :size="20" /></span>
        <div>
          <b>占道管理台</b>
          <span>管理员桌面控制台</span>
        </div>
      </div>

      <nav class="admin-nav" aria-label="管理台导航">
        <div
          v-for="group in ADMIN_NAV_GROUPS"
          :key="group.id"
          class="admin-nav-group"
          :class="{ 'is-active': isGroupActive(group) }"
        >
          <button
            type="button"
            class="admin-nav-group-head"
            :aria-expanded="isGroupExpanded(group.id)"
            :aria-controls="`admin-nav-group-${group.id}`"
            @click="toggleGroup(group.id)"
          >
            <span class="admin-nav-group-label">{{ group.label }}</span>
            <span
              v-if="!isGroupExpanded(group.id) && isGroupActive(group)"
              class="admin-nav-group-dot"
              title="当前页面在此分组"
              aria-hidden="true"
            ></span>
            <AppIcon class="admin-nav-caret" name="chevron" :size="13" />
          </button>
          <div
            :id="`admin-nav-group-${group.id}`"
            class="admin-nav-sub"
            :class="{ 'is-collapsed': !isGroupExpanded(group.id) }"
          >
            <RouterLink
              v-for="item in group.items"
              :key="item.id"
              :to="item.to"
              :title="item.description"
              :class="{ on: active === item.id }"
              :aria-current="active === item.id ? 'page' : undefined"
            >
              <AppIcon :name="item.icon" :size="18" />
              <span>{{ item.label }}</span>
            </RouterLink>
          </div>
        </div>
      </nav>
    </aside>

    <main class="admin-main">
      <header class="admin-header">
        <div class="admin-header-title">
          <h1>{{ title }}</h1>
          <p v-if="subtitle">{{ subtitle }}</p>
        </div>
        <div class="admin-header-right">
          <div v-if="$slots.actions" class="admin-header-actions">
            <slot name="actions" />
          </div>
          <!-- 当前登录管理员与退出登录：统一放在管理台顶栏右上角 -->
          <div class="admin-account">
            <span class="admin-account-avatar">{{ avatarText }}</span>
            <div class="admin-account-meta">
              <b>{{ auth.profile.name || '管理员' }}</b>
              <span>{{ roleLabel }}</span>
            </div>
            <button type="button" class="admin-btn sm admin-account-logout" title="退出管理台" @click="logout">
              <AppIcon name="logout" :size="15" />
              退出登录
            </button>
          </div>
        </div>
      </header>
      <div class="admin-content">
        <slot />
      </div>
    </main>
  </div>
</template>
