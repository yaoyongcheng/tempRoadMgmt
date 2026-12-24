<script setup lang="ts">
import { computed } from 'vue'
import type { LiveShape } from '@/utils/liveRoads'
import { customLegendShapePoints, isCustomLegendShape } from '@/utils/legendShapes'

/** 图例 / 地图点位形状记号：内置 □ ○ ◇ △ ☆ ◎，以及自定义多边形 / 星形（poly:N / star:N） */
const props = defineProps<{ shape: LiveShape; color: string }>()

const customPoints = computed(() =>
  isCustomLegendShape(props.shape) ? customLegendShapePoints(props.shape, 8, 8, 6.4) : '',
)
</script>

<template>
  <svg class="device-shape" viewBox="0 0 16 16" aria-hidden="true">
    <polygon v-if="customPoints" :points="customPoints" :fill="color" />
    <rect v-else-if="shape === 'square'" x="3" y="3" width="10" height="10" rx="1" :fill="color" />
    <circle v-else-if="shape === 'circle'" cx="8" cy="8" r="5.4" :fill="color" />
    <polygon v-else-if="shape === 'diamond'" points="8,1.8 14.2,8 8,14.2 1.8,8" :fill="color" />
    <polygon v-else-if="shape === 'triangle'" points="8,2.2 14.2,13.4 1.8,13.4" :fill="color" />
    <polygon
      v-else-if="shape === 'star'"
      points="8,1.4 9.7,5.65 14.28,5.96 10.76,8.9 11.88,13.34 8,10.9 4.12,13.34 5.24,8.9 1.72,5.96 6.3,5.65"
      :fill="color"
    />
    <g v-else>
      <circle cx="8" cy="8" r="5.4" :fill="color" />
      <circle cx="8" cy="8" r="3.3" fill="#fff" />
      <circle cx="8" cy="8" r="1.7" :fill="color" />
    </g>
  </svg>
</template>
