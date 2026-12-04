<script setup lang="ts">
import type { ComplaintStatus } from '@/types'

withDefaults(
  defineProps<{
    status: ComplaintStatus
    /** 未回复时的文案：劳务端是「已提交」，管理端是「待回复」 */
    pending?: string
  }>(),
  { pending: '已提交' },
)
</script>

<template>
  <span :class="`pill ${status.toLowerCase()}`">{{ status === 'REPLIED' ? '已回复' : pending }}</span>
</template>
