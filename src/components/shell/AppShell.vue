<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import AppIcon from '../ui/AppIcon.vue'
import TabBar from './TabBar.vue'

/**
 * 页面外壳：顶栏 + 内容区 + 可选底部操作条 + 可选标签栏
 *
 * 内容区两种模式：
 *   - 默认 page-scroll：纵向滚动，普通列表与表单用；
 *   - flush：page-fill，撑满且不滚动，地图 / 选路段这类自身管理滚动的页面用。
 */
const props = withDefaults(
  defineProps<{
    title: string
    /** true = 返回上一页；字符串 = 返回到指定路由 */
    back?: boolean | string
    tab?: 'home' | 'work' | 'map' | 'complaint' | 'mine'
    flush?: boolean
    /** 内容区不加内边距（地图页自己控制） */
    bare?: boolean
  }>(),
  { back: false, flush: false, bare: false },
)

const router = useRouter()
const auth = useAuthStore()

const home = computed(() => (auth.role === 'MANAGER' ? '/manager' : '/labor'))

function goBack(): void {
  if (typeof props.back === 'string') {
    router.push(props.back)
    return
  }
  // 直接打开详情页时没有上一页，回角色首页而不是退出应用
  if (window.history.length > 1) router.back()
  else router.replace(home.value)
}
</script>

<template>
  <div class="page">
    <header class="topbar" :class="{ 'has-right': $slots.right }">
      <div class="topbar-side">
        <button v-if="back" type="button" class="back-btn" aria-label="返回" @click="goBack">
          <AppIcon name="back" :size="22" />
        </button>
      </div>
      <h1>{{ title }}</h1>
      <div class="topbar-side right">
        <slot name="right" />
      </div>
    </header>

    <div :class="flush ? 'page-fill' : 'page-scroll'">
      <div :class="bare ? 'page-bare' : 'pad'">
        <slot />
      </div>
    </div>

    <div v-if="$slots.action" class="action-bar">
      <slot name="action" />
    </div>

    <TabBar v-if="tab" :tab="tab" />
  </div>
</template>

<style scoped>
.page-bare {
  min-height: 100%;
  display: flex;
  flex-direction: column;
}
</style>
