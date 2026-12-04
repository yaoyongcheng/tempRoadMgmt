<script setup lang="ts">
/** 单选圆点：设计稿里的选中态是蓝底白勾 */
defineProps<{ on?: boolean }>()
</script>

<template>
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <circle
      cx="8"
      cy="8"
      r="7"
      :fill="on ? '#3b7cff' : 'none'"
      :stroke="on ? '#3b7cff' : '#c5d0e0'"
      stroke-width="1.4"
    />
    <path
      v-if="on"
      d="M4.5 8.2 7 10.5 11.5 5.5"
      fill="none"
      stroke="#fff"
      stroke-width="1.6"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
</template>
