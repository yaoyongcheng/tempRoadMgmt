<script setup lang="ts">
import AppIcon from '@/components/ui/AppIcon.vue'

/** 管理台弹窗：遮罩 + 居中卡片，支持默认内容与 footer 插槽 */
withDefaults(
  defineProps<{
    open: boolean
    title: string
    width?: number
  }>(),
  { width: 560 },
)

const emit = defineEmits<{ (e: 'close'): void }>()

/** 只有点到遮罩本身（不是弹窗内部）才关闭 */
function onMaskDown(event: MouseEvent): void {
  if (event.target === event.currentTarget) emit('close')
}
</script>

<template>
  <div v-if="open" class="admin-modal-mask" @mousedown="onMaskDown">
    <div class="admin-modal" role="dialog" aria-modal="true" :style="{ width: `min(${width}px, 100%)` }">
      <div class="admin-modal-head">
        <h2>{{ title }}</h2>
        <button type="button" class="admin-icon-btn" aria-label="关闭" @click="emit('close')">
          <AppIcon name="close" :size="18" />
        </button>
      </div>
      <div class="admin-modal-body">
        <slot />
      </div>
      <div v-if="$slots.footer" class="admin-modal-foot">
        <slot name="footer" />
      </div>
    </div>
  </div>
</template>
