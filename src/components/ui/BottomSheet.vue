<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue'
import AppIcon from '../ui/AppIcon.vue'

/**
 * 底部弹层
 *
 * 用 Teleport 挂到 .app（#app-frame）上：页面内容区是滚动容器，
 * 直接放在里面会被 overflow 裁剪，且滚动时跟着移动。
 */
const props = withDefaults(
  defineProps<{
    open: boolean
    title: string
    /** 顶部是否显示关闭按钮文字 */
    closable?: boolean
  }>(),
  { closable: true },
)

const emit = defineEmits<{ close: [] }>()

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close')
}

watch(
  () => props.open,
  (open) => {
    if (open) window.addEventListener('keydown', onKey)
    else window.removeEventListener('keydown', onKey)
  },
  { immediate: true },
)

onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <Teleport to="#app-frame">
    <Transition name="sheet">
      <div v-if="open" class="mask" @click.self="emit('close')">
        <div class="sheet" role="dialog" aria-modal="true" :aria-label="title">
          <div class="sheet-hd">
            <b>{{ title }}</b>
            <button v-if="closable" type="button" aria-label="关闭" @click="emit('close')">
              关闭
            </button>
            <button v-else type="button" class="sheet-x" aria-label="关闭" @click="emit('close')">
              <AppIcon name="close" :size="18" />
            </button>
          </div>
          <slot />
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.sheet-enter-active,
.sheet-leave-active {
  transition: opacity var(--dur-base) var(--ease-out);
}

.sheet-enter-active .sheet,
.sheet-leave-active .sheet {
  transition: transform var(--dur-page) var(--ease-out);
}

.sheet-enter-from,
.sheet-leave-to {
  opacity: 0;
}

.sheet-enter-from .sheet,
.sheet-leave-to .sheet {
  transform: translateY(24px);
}

.sheet-x {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 4px;
  border: 0;
  background: none;
  color: var(--sub);
}
</style>
