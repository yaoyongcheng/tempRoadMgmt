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
    /**
     * 与字符串 back 搭配：true = 不看上一页，一律直接回到 back 指定的页面。
     * 劳务端的「新建 / 修改申请」和「申请详情」用它 —— 这两页可能从选段页、详情页、
     * 甚至外部链接进入，返回的一律要是申请列表，而不是「从哪来回哪去」。
     */
    backFixed?: boolean
    tab?: 'home' | 'work' | 'map' | 'live' | 'mine'
    flush?: boolean
    /** 内容区不加内边距（地图页自己控制） */
    bare?: boolean
  }>(),
  { back: false, backFixed: false, flush: false, bare: false },
)

const router = useRouter()
const auth = useAuthStore()

const home = computed(() => (auth.isApprover ? '/manager' : '/labor'))

function goBack(): void {
  if (typeof props.back === 'string') {
    /*
     * back-fixed：不看历史，一步落到指定页面。用 replace 而不是 push ——
     * 否则每次「返回」都在历史里叠一条列表页，再后退就会在列表与表单之间来回弹。
     * 层级（/labor = 1 < 表单 / 详情 = 2~3）已经让转场判成 pop，右滑退出不受影响。
     */
    if (props.backFixed) {
      router.replace(props.back)
      return
    }
    /*
     * 上一页只要不是详情页自身（比如从编辑页 push 回详情），就走 router.back()：
     * 这样列表页是「返回到原页面」而不是「新开一个列表」，能就地还原滚动位置与筛选
     * （见 stores/listView），从地图 / 冲突对比进来的也都回得去。
     * 上一页是详情页、或根本没有上一页（直接打开 / 刷新详情页）时，用 replace 回列表：
     * back 会跳出应用或又跳回编辑页，且 replace 不会在历史里再叠一层列表。
     */
    const prev = prevPath()
    if (prev && !prev.includes('/app/')) router.back()
    else router.replace(props.back)
    return
  }
  // 直接打开详情页时没有上一页，回角色首页而不是退出应用
  if (prevPath()) router.back()
  else router.replace(home.value)
}

/** 上一页的路径（hash 模式下 history.state.back 是完整 URL，取 hash 部分） */
function prevPath(): string {
  const back = (router.options.history.state as { back?: string | null } | undefined)?.back
  if (!back) return ''
  const idx = back.indexOf('#')
  return idx >= 0 ? back.slice(idx + 1) : back
}
</script>

<template>
  <div class="page">
    <header class="topbar" :class="{ 'has-right': $slots.right }">
      <div class="topbar-side">
        <!-- 左侧操作（如占道总图的「一键审批」）；没有传入时退回返回按钮 -->
        <slot name="left">
          <button v-if="back" type="button" class="back-btn" aria-label="返回" @click="goBack">
            <AppIcon name="back" :size="22" />
          </button>
        </slot>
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
