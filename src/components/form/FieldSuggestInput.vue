<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'

/**
 * 带历史记录模糊匹配建议的输入框：
 * - 点击（聚焦）时默认展示最近三条历史记录（不受当前已填内容影响）；
 * - 输入后按当前输入值实时模糊匹配（忽略大小写、包含匹配，前缀命中优先）；
 * - 点击候选项回填输入框；也可完全忽略候选项自由输入、编辑；
 * - 无匹配历史时只提示「可继续手动填写」，不阻止输入，也不参与任何校验。
 */
const props = withDefaults(
  defineProps<{
    modelValue: string
    suggestions: string[]
    placeholder?: string
    maxlength?: number
    type?: 'text' | 'tel'
    inputmode?: 'text' | 'tel' | 'numeric'
    ariaLabel?: string
    enterkeyhint?: 'next' | 'done' | 'search'
    emptyHint?: string
  }>(),
  {
    placeholder: '请输入',
    maxlength: undefined,
    type: 'text',
    inputmode: 'text',
    ariaLabel: '请输入',
    enterkeyhint: 'next',
    emptyHint: '无匹配历史记录，可继续手动填写',
  },
)

const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>()

/** 点击字段未输入时的最近历史条数 */
const RECENT_SHOWN = 3
/** 输入关键字后模糊匹配的最多展示条数 */
const MAX_SHOWN = 6

const open = ref(false)
const activeIndex = ref(-1)
/** 用户本次聚焦后实际输入的关键字；聚焦默认空串，展示最近记录 */
const keyword = ref('')
let blurTimer: ReturnType<typeof setTimeout> | null = null

const query = computed(() => keyword.value.trim().toLowerCase())

/** 候选池：去空白、去重并保持原有顺序 */
const pool = computed<string[]>(() => {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of props.suggestions) {
    const text = String(raw ?? '').trim()
    if (!text || seen.has(text)) continue
    seen.add(text)
    out.push(text)
  }
  return out
})

/** 实时模糊匹配：空输入展示最近记录，有输入时前缀命中在前、其余包含命中在后 */
const matched = computed<string[]>(() => {
  const list = pool.value
  const q = query.value
  if (!q) return list.slice(0, RECENT_SHOWN)
  const starts: string[] = []
  const includes: string[] = []
  for (const item of list) {
    const lower = item.toLowerCase()
    if (lower.startsWith(q)) starts.push(item)
    else if (lower.includes(q)) includes.push(item)
  }
  return [...starts, ...includes].slice(0, MAX_SHOWN)
})

interface HighlightPart {
  text: string
  hit: boolean
}

/** 把候选项按当前输入拆成命中 / 未命中片段，用于高亮显示 */
function partsOf(item: string): HighlightPart[] {
  const q = query.value
  if (!q) return [{ text: item, hit: false }]
  const at = item.toLowerCase().indexOf(q)
  if (at < 0) return [{ text: item, hit: false }]
  const parts: HighlightPart[] = [
    { text: item.slice(0, at), hit: false },
    { text: item.slice(at, at + q.length), hit: true },
    { text: item.slice(at + q.length), hit: false },
  ]
  return parts.filter((part) => part.text)
}

const listOpen = computed(() => open.value && (pool.value.length > 0 || Boolean(query.value)))

function clearBlurTimer(): void {
  if (blurTimer) {
    clearTimeout(blurTimer)
    blurTimer = null
  }
}

function onFocus(): void {
  clearBlurTimer()
  // 点击字段默认展示最近历史记录：清空本次会话的临时关键字（不影响输入框已有值）
  keyword.value = ''
  open.value = true
  activeIndex.value = -1
}

function onInput(event: Event): void {
  const value = (event.target as HTMLInputElement).value
  keyword.value = value
  emit('update:modelValue', value)
  open.value = true
  activeIndex.value = -1
}

function onBlur(): void {
  clearBlurTimer()
  // 留出点击候选项的时间（候选项按钮已阻止 mousedown 默认行为，双保险）
  blurTimer = setTimeout(() => {
    open.value = false
    keyword.value = ''
    activeIndex.value = -1
    blurTimer = null
  }, 140)
}

function pick(item: string): void {
  clearBlurTimer()
  emit('update:modelValue', item)
  open.value = false
  keyword.value = ''
  activeIndex.value = -1
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    open.value = false
    keyword.value = ''
    activeIndex.value = -1
    return
  }
  if (!listOpen.value || !matched.value.length) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    activeIndex.value = (activeIndex.value + 1) % matched.value.length
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    activeIndex.value = (activeIndex.value - 1 + matched.value.length) % matched.value.length
  } else if (event.key === 'Enter' && activeIndex.value >= 0) {
    event.preventDefault()
    const item = matched.value[activeIndex.value]
    if (item) pick(item)
  }
}

onBeforeUnmount(() => {
  clearBlurTimer()
})
</script>

<template>
  <div class="field-suggest">
    <input
      :value="modelValue"
      :type="type"
      :inputmode="inputmode"
      :maxlength="maxlength"
      :placeholder="placeholder"
      :aria-label="ariaLabel"
      :enterkeyhint="enterkeyhint"
      autocomplete="off"
      spellcheck="false"
      role="combobox"
      :aria-expanded="listOpen"
      aria-autocomplete="list"
      @input="onInput"
      @focus="onFocus"
      @blur="onBlur"
      @keydown="onKeydown"
    />
    <ul v-if="listOpen" class="field-suggest-list" role="listbox">
      <li v-if="!matched.length" class="field-suggest-empty" role="presentation">{{ emptyHint }}</li>
      <li
        v-for="(item, index) in matched"
        :key="item"
        role="option"
        :aria-selected="index === activeIndex"
      >
        <button
          type="button"
          :class="{ on: index === activeIndex }"
          @mousedown.prevent
          @click="pick(item)"
        >
          <span
            v-for="(part, partIndex) in partsOf(item)"
            :key="partIndex"
            :class="{ hit: part.hit }"
          >{{ part.text }}</span>
        </button>
      </li>
    </ul>
  </div>
</template>
