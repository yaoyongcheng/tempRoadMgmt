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

/**
 * 弹层多半是在 pointerup 里被打开的（点地图路段/气泡），紧接着浏览器还会补发一次
 * click，落点正好在刚铺开的遮罩上，会立刻触发「点空白关闭」——手机上看着就是
 * 「点了一下，弹层闪一下就没了」。刚打开的一小段时间内忽略遮罩点击，把这次
 * 穿透点击吃掉即可。这里不依赖调用方，任何从指针事件里打开弹层的地方都受益。
 */
const OPEN_GUARD_MS = 350
let openedAt = 0

function onMaskClick(): void {
  if (performance.now() - openedAt < OPEN_GUARD_MS) return
  emit('close')
}

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close')
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      openedAt = performance.now()
      window.addEventListener('keydown', onKey)
    } else {
      window.removeEventListener('keydown', onKey)
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <Teleport to="#app-frame">
    <Transition name="sheet">
      <div v-if="open" class="mask" @click.self="onMaskClick">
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
