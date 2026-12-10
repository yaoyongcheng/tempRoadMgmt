<script setup lang="ts">
import { computed } from 'vue'
import type { AppStatus } from '@/types'
import { statusLabel } from '@/utils/format'

const props = defineProps<{ status: AppStatus }>()
// 待场保部与待片区经理同属「待审批」，复用一套配色
const cls = computed(() => `pill ${props.status === 'SITE_PENDING' ? 'pending' : props.status.toLowerCase()}`)
</script>

<template>
  <span :class="cls">{{ statusLabel(status) }}</span>
</template>
