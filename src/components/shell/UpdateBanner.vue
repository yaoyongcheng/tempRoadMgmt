<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useUiStore } from '@/stores/ui'
import { applyUpdate, onUpdateReady } from '@/utils/pwa'

/**
 * 新版本提示
 *
 * 现场用户不会主动刷新，SW 换代后如果不提示，旧界面会一直跑到下次冷启动。
 * 这里只在「页面可见且正在使用」时给一条可点提示，不擅自刷新打断填写。
 */
const ui = useUiStore()
const dismissed = ref(false)

onMounted(() => {
  onUpdateReady(() => ui.markUpdateReady())
})
</script>

<template>
  <Transition name="banner">
    <div v-if="ui.updateReady && !dismissed" class="update-banner" role="status">
      <span>新版本已就绪</span>
      <button type="button" @click="applyUpdate">立即刷新</button>
      <button type="button" class="close" aria-label="稍后再说" @click="dismissed = true">×</button>
    </div>
  </Transition>
</template>

<style scoped>
/* 提示条是绝对定位的，位移不会推动底栏；上浮 + 淡入与底部的弹层保持同一手感 */
.banner-enter-active,
.banner-leave-active {
  transition: opacity var(--dur-base) var(--ease-out),
    transform var(--dur-base) var(--ease-out);
}

.banner-enter-from,
.banner-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>
