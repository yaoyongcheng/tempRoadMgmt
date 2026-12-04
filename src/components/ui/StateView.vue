<script setup lang="ts">
/** 列表/详情的三态占位：加载中、失败重试、空数据 */
withDefaults(
  defineProps<{
    loading?: boolean
    error?: string
    empty?: string
    emptySub?: string
  }>(),
  { loading: false, error: '', empty: '', emptySub: '' },
)

defineEmits<{ retry: [] }>()
</script>

<template>
  <div v-if="loading" class="state" role="status" aria-live="polite">
    <span class="spinner" aria-hidden="true" />
    <p>正在加载…</p>
  </div>

  <div v-else-if="error" class="state error" role="alert">
    <p>{{ error }}</p>
    <button type="button" class="btn ghost" @click="$emit('retry')">重新加载</button>
  </div>

  <div v-else-if="empty" class="empty">
    {{ empty }}
    <span v-if="emptySub" class="empty-sub">{{ emptySub }}</span>
  </div>
</template>
