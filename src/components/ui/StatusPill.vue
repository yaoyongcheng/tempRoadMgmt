<script setup lang="ts">
import { computed } from 'vue'
import type { AppStatus } from '@/types'
import { statusLabel } from '@/utils/format'

const props = defineProps<{ status: AppStatus }>()
const cls = computed(() => `pill ${props.status.toLowerCase()}`)
</script>

<template>
  <span :class="cls">{{ statusLabel(status) }}</span>
</template>
