<script setup lang="ts">
/**
 * 数量步进器（车辆数量等小整数）
 *
 * 为什么不用 `<input type="number">`：
 *   - iOS Safari 从来不给 number 输入框画上下箭头，用户看不到「能加减」的暗示；
 *   - 配合「输入即回写成 ≥ min」的处理，删空的一瞬间就被回填成 1，等于清不空、改不了。
 * 所以这里用 text + inputmode=numeric（拉起数字键盘，但不受 number 控件的怪行为影响），
 * 右侧自带一对上下箭头；输入过程中允许暂时为空，失焦/点箭头时再回到合法值。
 */
import { onBeforeUnmount, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    modelValue: number
    min?: number
    max?: number
    /** 无障碍标签，如「数量」 */
    label?: string
  }>(),
  { min: 1, max: 999, label: '数量' },
)

const emit = defineEmits<{ 'update:modelValue': [number] }>()

const inputEl = ref<HTMLInputElement | null>(null)
/** 输入框里的原文：允许为空字符串（正在删），不立刻被外部值覆盖 */
const buf = ref(String(props.modelValue))

const clamp = (n: number): number => Math.min(props.max, Math.max(props.min, Math.trunc(n)))

// 外部改了值（换车型、撤销、载入草稿）：没在输入时同步显示，避免和用户正在敲的内容打架
watch(
  () => props.modelValue,
  (next) => {
    if (document.activeElement !== inputEl.value) buf.value = String(next)
  },
)

function emitIfChanged(next: number): void {
  if (next !== props.modelValue) emit('update:modelValue', next)
}

function onInput(event: Event): void {
  const el = event.target as HTMLInputElement
  // 数字键盘也可能粘出空格、小数点、全角数字，先过滤成纯数字再回写，界面不会出现非法字符
  const digits = el.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '')
  if (digits !== el.value) el.value = digits
  buf.value = digits
  // 空串就让它空着 —— 这是「清空」的关键，等 blur / 点箭头时再兜底
  if (digits === '') return
  emitIfChanged(clamp(Number(digits)))
}

function onBlur(): void {
  if (buf.value === '') {
    buf.value = String(props.modelValue)
    return
  }
  const next = clamp(Number(buf.value))
  buf.value = String(next)
  emitIfChanged(next)
}

/** 键盘上下键 / 回车：桌面上也能调 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    step(1)
  } else if (event.key === 'ArrowDown') {
    event.preventDefault()
    step(-1)
  }
}

function step(delta: number): void {
  // 空着时以当前模型值为基准，避免「清空后点 + 变成 1」
  const base = buf.value === '' ? props.modelValue : clamp(Number(buf.value))
  const next = clamp((Number.isFinite(base) ? base : props.modelValue) + delta)
  buf.value = String(next)
  emitIfChanged(next)
}

/* ------------------------------ 长按连续加减 ------------------------------ */
/** 按住 0.4s 后开始每 0.11s 走一格，避免连点十几次才能从 20 调到 1 */
const HOLD_DELAY = 400
const HOLD_GAP = 110
let holdTimer: ReturnType<typeof setTimeout> | null = null
let holdRepeat: ReturnType<typeof setInterval> | null = null
let pressedByPointer = false

function clearHold(): void {
  if (holdTimer) clearTimeout(holdTimer)
  if (holdRepeat) clearInterval(holdRepeat)
  holdTimer = null
  holdRepeat = null
}

function onStepDown(delta: number, event: PointerEvent): void {
  // 鼠标只认左键；触屏 / 手写笔不校验 button
  if (event.pointerType === 'mouse' && event.button !== 0) return
  pressedByPointer = true
  const el = event.currentTarget as HTMLElement
  try {
    el.setPointerCapture(event.pointerId)
  } catch {
    /* 个别 WebView 不支持，忽略 */
  }
  step(delta)
  clearHold()
  holdTimer = setTimeout(() => {
    holdRepeat = setInterval(() => step(delta), HOLD_GAP)
  }, HOLD_DELAY)
}

function onStepClick(delta: number): void {
  // 指针按下时已经走过一格，click 只负责键盘（Enter / 空格）触发的场景
  if (pressedByPointer) {
    pressedByPointer = false
    return
  }
  step(delta)
}

onBeforeUnmount(clearHold)
</script>

<template>
  <div class="count-box">
    <input
      ref="inputEl"
      class="count-input"
      type="text"
      inputmode="numeric"
      pattern="[0-9]*"
      autocomplete="off"
      :aria-label="label"
      :value="buf"
      @input="onInput"
      @blur="onBlur"
      @keydown="onKeydown"
    />
    <div class="count-step">
      <button
        type="button"
        class="count-up"
        :aria-label="`增加${label}`"
        @pointerdown="onStepDown(1, $event)"
        @pointerup="clearHold"
        @pointercancel="clearHold"
        @pointerleave="clearHold"
        @blur="clearHold"
        @click="onStepClick(1)"
      >
        <svg viewBox="0 0 10 6" aria-hidden="true"><path d="M5 0 10 6H0z" /></svg>
      </button>
      <button
        type="button"
        class="count-down"
        :aria-label="`减少${label}`"
        @pointerdown="onStepDown(-1, $event)"
        @pointerup="clearHold"
        @pointercancel="clearHold"
        @pointerleave="clearHold"
        @blur="clearHold"
        @click="onStepClick(-1)"
      >
        <svg viewBox="0 0 10 6" aria-hidden="true"><path d="M0 0h10L5 6z" /></svg>
      </button>
    </div>
  </div>
</template>
