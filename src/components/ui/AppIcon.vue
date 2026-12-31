<script setup lang="ts">
import { computed } from 'vue'

/**
 * 通用线性图标
 *
 * 全站统一 24 栅格、1.8 描边、圆角端点，尺寸由 size 控制。
 * 图标内容为内部常量，使用 v-html 渲染可以避免为每个图标写一遍 <path>。
 */
const props = withDefaults(
  defineProps<{
    name: keyof typeof ICONS | string
    size?: number
    strokeWidth?: number
  }>(),
  { size: 22, strokeWidth: 1.8 },
)

const ICONS = {
  back: '<path d="M15 5 8 12l7 7" stroke-linecap="round" stroke-linejoin="round"/>',
  chevron: '<path d="M9 6l6 6-6 6" stroke-linecap="round" stroke-linejoin="round"/>',
  down: '<path d="m6 9 6 6 6-6" stroke-linecap="round" stroke-linejoin="round"/>',
  search:
    '<circle cx="11" cy="11" r="6.5"/><path d="M16 16.5 20 20.5" stroke-linecap="round"/>',
  copy: '<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6.5A1.5 1.5 0 0 0 14.5 5h-8A1.5 1.5 0 0 0 5 6.5v8A1.5 1.5 0 0 0 6.5 16H8" stroke-linecap="round"/>',
  plus: '<path d="M12 5v14M5 12h14" stroke-linecap="round"/>',
  minus: '<path d="M5 12h14" stroke-linecap="round"/>',
  close: '<path d="M6 6l12 12M18 6 6 18" stroke-linecap="round"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7" stroke-linecap="round" stroke-linejoin="round"/>',
  user:
    '<circle cx="12" cy="8" r="3.2"/><path d="M5 19c1.5-3.1 3.9-4.6 7-4.6S17.5 15.9 19 19" stroke-linecap="round"/>',
  phone:
    '<path d="M8.2 4.8h2.2l1.2 2.8-1.6 1.1a11.2 11.2 0 0 0 5.3 5.3l1.1-1.6 2.8 1.2v2.2c0 .7-.6 1.3-1.3 1.2A14.2 14.2 0 0 1 6.9 6.1c-.1-.7.5-1.3 1.3-1.3z" stroke-linejoin="round"/>',
  lock:
    '<rect x="6" y="10" width="12" height="9" rx="2"/><path d="M8.5 10V8a3.5 3.5 0 0 1 7 0v2" stroke-linecap="round"/>',
  eye:
    '<path d="M2.5 12S6.2 6.5 12 6.5 21.5 12 21.5 12 17.8 17.5 12 17.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.4"/>',
  'eye-off':
    '<path d="M2.5 12S6.2 6.5 12 6.5 21.5 12 21.5 12 17.8 17.5 12 17.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.4"/><path d="M5 19 19 5" stroke-linecap="round"/>',
  doc: '<rect x="5" y="4" width="14" height="16" rx="2"/><path d="M8 9h8M8 13h8M8 17h5" stroke-linecap="round"/>',
  print:
    '<path d="M7 8.5V4.5h10v4" stroke-linejoin="round"/><rect x="4.5" y="8.5" width="15" height="8" rx="2"/><path d="M7 13.5h10v5.5H7z" stroke-linejoin="round"/><path d="M16.5 11.5h.5" stroke-linecap="round"/>',
  clipboard:
    '<rect x="5" y="4" width="14" height="16" rx="2"/><path d="M9 4.5V3.5h6v1M8 10h8M8 14h8M8 18h5" stroke-linecap="round"/>',
  map: '<path d="M9 4.5 4 6.5v13l5-2 6 2 5-2v-13l-5 2-6-2z" stroke-linejoin="round"/><path d="M9 4.5v13M15 6.5v13"/>',
  speaker:
    '<path d="M5 9.5h4.2L15 6.2v11.6l-5.8-3.3H5a1.5 1.5 0 0 1-1.5-1.5v-2a1.5 1.5 0 0 1 1.5-1.5z" stroke-linejoin="round"/><path d="M17.2 9.2a3.2 3.2 0 0 1 0 5.6" stroke-linecap="round"/>',
  camera:
    '<path d="M4 8.5h3l1.5-2h7L17 8.5h3a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5a1 1 0 0 1 1-1z" stroke-linejoin="round"/><circle cx="12" cy="13.5" r="3.2"/>',
  image:
    '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m4.5 18 5-5 4 4 2.5-2.5 3.5 3.5" stroke-linecap="round" stroke-linejoin="round"/>',
  calendar:
    '<rect x="4" y="5.5" width="16" height="14" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" stroke-linecap="round"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2" stroke-linecap="round"/>',
  edit: '<path d="M4 20h4l10-10-4-4L4 16v4z" stroke-linejoin="round"/><path d="M13.5 5.5 18 10" stroke-linecap="round"/>',
  logout:
    '<path d="M14 5H6.5A1.5 1.5 0 0 0 5 6.5v11A1.5 1.5 0 0 0 6.5 19H14" stroke-linecap="round"/><path d="M17 8.5 20.5 12 17 15.5M10 12h10" stroke-linecap="round" stroke-linejoin="round"/>',
  refresh:
    '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" stroke-linecap="round"/><path d="M19.5 4.5V8h-3.5" stroke-linecap="round" stroke-linejoin="round"/>',
  warn: '<path d="M12 4.5 21 19.5H3L12 4.5z" stroke-linejoin="round"/><path d="M12 10v4.2M12 17.2v.1" stroke-linecap="round"/>',
  location:
    '<path d="M12 21s6.5-6.1 6.5-11A6.5 6.5 0 0 0 5.5 10c0 4.9 6.5 11 6.5 11z" stroke-linejoin="round"/><circle cx="12" cy="10" r="2.4"/>',
  trash:
    '<path d="M5 7h14M9.5 7V5.5h5V7M7 7l1 12h8l1-12" stroke-linecap="round" stroke-linejoin="round"/>',
  filter: '<path d="M4 6h16l-6 7v6l-4-2v-4L4 6z" stroke-linejoin="round"/>',
  book: '<path d="M5 5.5h6a3 3 0 0 1 3 3V20a2.5 2.5 0 0 0-2.5-2.5H5V5.5z" stroke-linejoin="round"/><path d="M19 5.5h-3a3 3 0 0 0-3 3V20" stroke-linejoin="round"/>',
  shield:
    '<path d="M12 3.5 19 6v6c0 4-3 7.2-7 8.5-4-1.3-7-4.5-7-8.5V6l7-2.5z" stroke-linejoin="round"/><path d="m9.2 12 2 2 3.6-4" stroke-linecap="round" stroke-linejoin="round"/>',
  legend:
    '<rect x="4" y="5" width="16" height="14" rx="2"/><rect x="7" y="8.5" width="3.5" height="3.5" rx="0.8"/><path d="M13 9h4.5M13 13.5h4.5M7.5 15.2h3" stroke-linecap="round"/>',
  external:
    '<path d="M13.5 5H19v5.5M19 5l-7.5 7.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M10.5 6.5H7A1.5 1.5 0 0 0 5.5 8v9A1.5 1.5 0 0 0 7 18.5h9a1.5 1.5 0 0 0 1.5-1.5v-3.5" stroke-linecap="round" stroke-linejoin="round"/>',
} as const

const inner = computed(() => ICONS[props.name as keyof typeof ICONS] ?? ICONS.doc)
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    :stroke-width="strokeWidth"
    aria-hidden="true"
    focusable="false"
    v-html="inner"
  />
</template>
