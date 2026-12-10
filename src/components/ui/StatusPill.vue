<script setup lang="ts">
import { computed } from 'vue'
import type { AppStatus } from '@/types'
import { statusLabel } from '@/utils/format'

const props = defineProps<{ status: AppStatus }>()
// 预审批（片区经理已通过、待场保部）单独一套配色，和「待审批」区分开
const cls = computed(() => `pill ${props.status === 'SITE_PENDING' ? 'pre' : props.status.toLowerCase()}`)
</script>

<template>
  <span :class="cls">{{ statusLabel(status) }}</span>
</template>
