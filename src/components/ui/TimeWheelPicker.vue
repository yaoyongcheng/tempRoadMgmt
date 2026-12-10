<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { TimeChoice } from '@/utils/time'
import BottomSheet from './BottomSheet.vue'

/**
 * 滚动式时间选择（时 / 分两列滚轮）
 *
 * 只负责「选」：可选项由调用方按占道时段和先后顺序过滤好再传进来，
 * 滚轮里根本没有越界或倒序的格子，用户怎么滚都滚不出合法范围。
 * 分钟是 1 分钟一格，不再是半小时档位。
 */
const ROW = 44
/** 滚动停下多久算「选定」，太短会在惯性滚动中被反复打断 */
const SETTLE_MS = 140

const props = withDefaults(
  defineProps<{
    open: boolean
    title: string
    hint?: string
    /** 可选时间，按 offset 升序，至少一项 */
    choices: TimeChoice[]
    /** 当前值：距占道时段起点的分钟数 */
    value: number
  }>(),
  { hint: '' },
)

const emit = defineEmits<{ close: []; confirm: [choice: TimeChoice] }>()

const hourEl = ref<HTMLElement | null>(null)
const minEl = ref<HTMLElement | null>(null)

/** 小时列：按「天 + 小时」去重；跨日时 18 时会出现两次（当日 / 次日） */
const hours = computed(() => {
  const out: { key: string; day: number; hour: number; text: string; dayText: string }[] = []
  for (const item of props.choices) {
    const key = `${item.day}-${item.hour}`
    if (out.some((h) => h.key === key)) continue
    out.push({
      key,
      day: item.day,
      hour: item.hour,
      text: `${String(item.hour).padStart(2, '0')}时`,
      dayText: item.dayText,
    })
  }
  return out
})

const hourKey = ref('')
const minute = ref(0)
/** 两列的当前视觉位置（跟着滚动走，用于高亮） */
const hourIndex = ref(0)
const minIndex = ref(0)

const minutes = computed(() =>
  props.choices.filter((item) => `${item.day}-${item.hour}` === hourKey.value).map((item) => item.minute),
)

const selected = computed(
  () =>
    props.choices.find(
      (item) => `${item.day}-${item.hour}` === hourKey.value && item.minute === minute.value,
    ) ?? null,
)

const selectedLabel = computed(() => selected.value?.label ?? '')

function clampIndex(index: number, length: number): number {
  if (length <= 0) return 0
  return Math.max(0, Math.min(length - 1, index))
}

/** 分钟数换成列表里的下标；该分钟在当前小时里不存在时取最近的一个 */
function minuteIndex(): number {
  const list = minutes.value
  if (!list.length) return 0
  if (!list.includes(minute.value)) {
    minute.value = list.reduce(
      (best, m) => (Math.abs(m - minute.value) < Math.abs(best - minute.value) ? m : best),
      list[0],
    )
  }
  return Math.max(0, list.indexOf(minute.value))
}

async function scrollColumn(el: HTMLElement | null, index: number, smooth: boolean): Promise<void> {
  await nextTick()
  el?.scrollTo({ top: index * ROW, behavior: smooth ? 'smooth' : 'auto' })
}

/**
 * 把滚轮对齐到当前选中的位置。
 *
 * 只对齐「刚刚变了的那一列的另一侧」：用户正在滚的那一列交给 scroll-snap 自己吸附，
 * 否则程序化的平滑滚动会和手指/惯性滚动互相打断，落点会跳格。
 * parts='both' 只在打开弹层和点选整行时用。
 */
async function align(parts: 'both' | 'minute', smooth: boolean): Promise<void> {
  const minAt = minuteIndex()
  minIndex.value = minAt
  if (parts === 'both') {
    hourIndex.value = Math.max(0, hours.value.findIndex((item) => item.key === hourKey.value))
    await scrollColumn(hourEl.value, hourIndex.value, smooth)
  }
  await scrollColumn(minEl.value, minAt, smooth)
}

/** 打开时按传进来的值定位；值不在可选范围内（存量数据越界）就落到最近的一格 */
async function locate(): Promise<void> {
  const list = props.choices
  if (!list.length) return
  let best = list[0]
  for (const item of list) {
    if (Math.abs(item.offset - props.value) < Math.abs(best.offset - props.value)) best = item
  }
  hourKey.value = `${best.day}-${best.hour}`
  minute.value = best.minute
  await nextTick()
  // 再等一帧：弹层刚开始播放进场动画时容器高度还没定，scrollTop 会打不进去
  requestAnimationFrame(() => void align('both', false))
}

watch(
  () => props.open,
  (open) => {
    if (!open) return
    void locate()
  },
  { immediate: true },
)

let hourTimer: ReturnType<typeof setTimeout> | undefined
let minTimer: ReturnType<typeof setTimeout> | undefined

function stopTimers(): void {
  clearTimeout(hourTimer)
  clearTimeout(minTimer)
}

function onHourScroll(): void {
  const el = hourEl.value
  if (!el) return
  hourIndex.value = clampIndex(Math.round(el.scrollTop / ROW), hours.value.length)
  clearTimeout(hourTimer)
  hourTimer = setTimeout(() => {
    const target = hours.value[hourIndex.value]
    if (!target || target.key === hourKey.value) return
    hourKey.value = target.key
    // 换了小时，分钟列的长度可能变短（边界那一档），重新夹一次并对齐；小时列本身不再动
    void align('minute', true)
  }, SETTLE_MS)
}

function onMinuteScroll(): void {
  const el = minEl.value
  if (!el) return
  minIndex.value = clampIndex(Math.round(el.scrollTop / ROW), minutes.value.length)
  clearTimeout(minTimer)
  minTimer = setTimeout(() => {
    const next = minutes.value[minIndex.value]
    if (next === undefined || next === minute.value) return
    // 分钟列停在手指松开的位置，只需记下选中值，不再回滚一次
    minute.value = next
  }, SETTLE_MS)
}

function pickHour(index: number): void {
  const target = hours.value[index]
  if (!target) return
  hourKey.value = target.key
  hourIndex.value = index
  void scrollColumn(hourEl.value, index, true)
  void align('minute', true)
}

function pickMinute(index: number): void {
  const next = minutes.value[index]
  if (next === undefined) return
  minute.value = next
  minIndex.value = index
  void scrollColumn(minEl.value, index, true)
}

function confirm(): void {
  if (!selected.value) return
  emit('confirm', selected.value)
}

onBeforeUnmount(stopTimers)
</script>

<template>
  <BottomSheet :open="open" :title="title" @close="emit('close')">
    <p class="wheel-hint">{{ hint }}</p>
    <div class="wheel-focus">{{ selectedLabel || '暂无可选时间' }}</div>

    <div class="wheel" :class="{ 'is-single': hours.length <= 1 }">
      <div class="wheel-band" aria-hidden="true" />
      <div
        v-if="hours.length > 1"
        ref="hourEl"
        class="wheel-col"
        role="listbox"
        aria-label="小时"
        @scroll.passive="onHourScroll"
      >
        <div class="wheel-pad" aria-hidden="true" />
        <button
          v-for="(item, index) in hours"
          :key="item.key"
          type="button"
          class="wheel-item"
          :class="{ on: index === hourIndex }"
          @click="pickHour(index)"
        >
          <em>{{ item.dayText }}</em>
          {{ item.text }}
        </button>
        <div class="wheel-pad" aria-hidden="true" />
      </div>

      <div
        ref="minEl"
        class="wheel-col is-minute"
        role="listbox"
        aria-label="分钟"
        @scroll.passive="onMinuteScroll"
      >
        <div class="wheel-pad" aria-hidden="true" />
        <button
          v-for="(item, index) in minutes"
          :key="item"
          type="button"
          class="wheel-item"
          :class="{ on: index === minIndex }"
          @click="pickMinute(index)"
        >
          {{ String(item).padStart(2, '0') }}分
        </button>
        <div class="wheel-pad" aria-hidden="true" />
      </div>
    </div>

    <div class="wheel-act">
      <button type="button" class="btn ghost" @click="emit('close')">取消</button>
      <button type="button" class="btn primary" :disabled="!selected" @click="confirm">确定</button>
    </div>
  </BottomSheet>
</template>

<style scoped>
.wheel-hint {
  margin: 0;
  color: var(--sub);
  font-size: 12px;
  line-height: 1.5;
}

.wheel-focus {
  margin: 6px 0 2px;
  font-size: 16px;
  font-weight: 700;
  color: #1e2a44;
  text-align: center;
}

/* 视口固定 4 行：选中行居中，上下各留出 1 行多的余量，滚到首末格时不会出现大片空白 */
.wheel {
  position: relative;
  display: flex;
  height: 176px;
  overflow: hidden;
}

.wheel::before,
.wheel::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  height: 44px;
  z-index: 2;
  pointer-events: none;
}

.wheel::before {
  top: 0;
  background: linear-gradient(#fff, #ffffff00);
}

.wheel::after {
  bottom: 0;
  background: linear-gradient(#ffffff00, #fff);
}

.wheel-band {
  position: absolute;
  top: 66px;
  left: 4px;
  right: 4px;
  height: 44px;
  border-radius: 10px;
  background: #f2f6ff;
  box-shadow: inset 0 0 0 1px #e2ecff;
}

.wheel-col {
  position: relative;
  flex: 1;
  min-width: 0;
  height: 100%;
  overflow-y: auto;
  scroll-snap-type: y mandatory;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
  /* 自身是滚动容器，祖先的 touch-action 不参与计算，必须在这里兜住双击放大；
     用 manipulation 而非 pan-y：iOS 只认前者，纵向滚动与惯性不受影响 */
  touch-action: manipulation;
}

.wheel-col::-webkit-scrollbar {
  display: none;
}

.wheel-col.is-minute {
  flex: 0 0 38%;
  border-left: 1px solid var(--line);
}

/* 可选时间都落在同一个小时里（短时作业很常见）：小时列只剩一行，收起来只留分钟列 */
.wheel.is-single .wheel-col.is-minute {
  flex: 1;
  border-left: 0;
}

.wheel-pad {
  height: 66px;
}

.wheel-item {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 100%;
  height: 44px;
  padding: 0 4px;
  border: 0;
  background: none;
  scroll-snap-align: center;
  font-size: 14px;
  color: var(--sub);
  white-space: nowrap;
}

.wheel-item em {
  font-style: normal;
  font-size: 11px;
  color: #aab4c6;
}

.wheel-item.on {
  color: #1e2a44;
  font-weight: 700;
}

.wheel-item.on em {
  color: #5c6b82;
}

.wheel-act {
  display: flex;
  gap: 10px;
  margin-top: 16px;
  padding-bottom: 4px;
}

.wheel-act .btn {
  flex: 1;
  min-height: 42px;
}

.wheel-act .btn[disabled] {
  opacity: 0.5;
}
</style>
