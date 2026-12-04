<script setup lang="ts">
import { computed } from 'vue'
import { DEVICE_COLORS } from '@/types'

/** 四种主力车辆的简化俯视图形，配合颜色区分（与图例、气泡一致） */
const props = defineProps<{ name: string }>()
const fill = computed(() => DEVICE_COLORS[props.name] || '#6B7785')
</script>

<template>
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <g v-if="name === '天泵'" :fill="fill">
      <rect x="1" y="9" width="11" height="3.2" rx="1" />
      <rect x="1" y="6.6" width="4" height="2.6" />
      <polygon points="6,8.2 7.2,8.2 12.4,2.4 11.2,1.6" />
      <polygon points="11.2,1.6 12.4,2.4 15,1.2 13.6,0.4" />
      <circle cx="3.2" cy="13.2" r="1.3" fill="#fff" :stroke="fill" stroke-width="1" />
      <circle cx="9.2" cy="13.2" r="1.3" fill="#fff" :stroke="fill" stroke-width="1" />
    </g>
    <g v-else-if="name === '随车吊'" :fill="fill">
      <rect x="0.5" y="9" width="14" height="3.2" rx="1" />
      <rect x="0.5" y="6.4" width="4.2" height="2.8" />
      <rect x="6.2" y="2.2" width="1.8" height="7" />
      <polygon points="8,2.8 13.2,5.2 13.2,6.6 8,4.4" />
      <circle cx="3" cy="13.2" r="1.3" fill="#fff" :stroke="fill" stroke-width="1" />
      <circle cx="11" cy="13.2" r="1.3" fill="#fff" :stroke="fill" stroke-width="1" />
    </g>
    <g v-else-if="name === '地泵'" :fill="fill">
      <rect x="0.5" y="3.2" width="7.2" height="9" rx="1.2" />
      <rect x="7.4" y="6.4" width="7.6" height="2.2" rx="0.8" />
      <circle cx="3" cy="6.2" r="1.3" fill="#fff" />
      <rect x="2" y="8.6" width="4" height="1.2" rx="0.4" fill="#fff" />
    </g>
    <rect v-else-if="name === '混凝土泵车'" x="1" y="4" width="14" height="8" rx="4" :fill="fill" />
    <rect
      v-else-if="name === '其他'"
      x="2"
      y="2"
      width="12"
      height="12"
      fill="none"
      :stroke="fill"
      stroke-width="2"
    />
    <g v-else :fill="fill">
      <rect x="0.5" y="8.4" width="12" height="3.4" rx="1" />
      <rect x="0.5" y="5.4" width="4.4" height="3.2" />
      <polygon points="5.2,7.6 6.4,7.6 14.2,1 13,0.2" />
      <circle cx="14.2" cy="0.8" r="1.1" />
      <circle cx="3.2" cy="13.1" r="1.3" fill="#fff" :stroke="fill" stroke-width="1" />
      <circle cx="9.4" cy="13.1" r="1.3" fill="#fff" :stroke="fill" stroke-width="1" />
    </g>
  </svg>
</template>
