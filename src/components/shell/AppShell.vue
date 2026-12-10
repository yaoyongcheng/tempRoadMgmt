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
    tab?: 'home' | 'work' | 'map' | 'live' | 'mine'
    flush?: boolean
    /** 内容区不加内边距（地图页自己控制） */
    bare?: boolean
  }>(),
  { back: false, flush: false, bare: false },
)

const router = useRouter()
const auth = useAuthStore()

const home = computed(() => (auth.isApprover ? '/manager' : '/labor'))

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
/*
 * bare：内容自己管理高度（地图 / 抽屉类页面）。
 *
 * 这里必须是 height:100% 而不是 min-height:100%：min-height 只保证「至少」，内容比容器高时
 * 这一层会被内容撑大，里面的 flex:1 容器（.pick-work / .sheet-work）就会拿到一个比真实可视区
 * 大得多的 clientHeight —— 抽屉按它算档位，第一屏的高度直接超出屏幕。给成确定高度后，
 * 溢出交给内部自己的滚动容器处理。
 */
.page-bare {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
</style>
