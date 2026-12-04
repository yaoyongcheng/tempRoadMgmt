<script setup lang="ts">
import { computed } from 'vue'

/**
 * 双滑块里程选择
 *
 * 两个 range 叠加在同一轨道上，各自控件只在 thumb 上接收指针（CSS pointer-events），
 * 这样既能拖动，又不会互相抢事件。里程值由父组件受控。
 */
const props = defineProps<{
  min: number
  max: number
  step: number
  start: number
  end: number
  startLabel?: string
  endLabel?: string
}>()

const emit = defineEmits<{ change: [start: number, end: number] }>()

const span = computed(() => Math.max(1, props.max - props.min))
const left = computed(() => ((props.start - props.min) / span.value) * 100)
const right = computed(() => ((props.end - props.min) / span.value) * 100)

function onStart(event: Event): void {
  const value = Number((event.target as HTMLInputElement).value)
  emit('change', Math.min(value, props.end - props.step), props.end)
}

function onEnd(event: Event): void {
  const value = Number((event.target as HTMLInputElement).value)
  emit('change', props.start, Math.max(value, props.start + props.step))
}
</script>

<template>
  <div class="dual">
    <div class="dual-rail">
      <i :style="{ left: `${left}%`, width: `${Math.max(0, right - left)}%` }" />
    </div>
    <input
      type="range"
      :min="min"
      :max="max"
      :step="step"
      :value="start"
      :aria-label="startLabel || '起点里程'"
      @input="onStart"
    />
    <input
      type="range"
      :min="min"
      :max="max"
      :step="step"
      :value="end"
      :aria-label="endLabel || '终点里程'"
      @input="onEnd"
    />
  </div>
</template>
