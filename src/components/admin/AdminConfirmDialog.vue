<script setup lang="ts">
import AdminModal from './AdminModal.vue'

/** 管理台确认弹窗：删除 / 停用 / 更新地图等不可逆或耗时操作前的二次确认 */
withDefaults(
  defineProps<{
    open: boolean
    title: string
    message: string
    confirmText?: string
    cancelText?: string
    danger?: boolean
    busy?: boolean
  }>(),
  { confirmText: '确认', cancelText: '取消', danger: false, busy: false },
)

const emit = defineEmits<{ (e: 'confirm'): void; (e: 'close'): void }>()
</script>

<template>
  <AdminModal :open="open" :title="title" :width="440" @close="emit('close')">
    <p class="admin-confirm-text">{{ message }}</p>
    <template #footer>
      <button type="button" class="admin-btn" :disabled="busy" @click="emit('close')">
        {{ cancelText }}
      </button>
      <button
        type="button"
        class="admin-btn"
        :class="danger ? 'danger-solid' : 'primary'"
        :disabled="busy"
        @click="emit('confirm')"
      >
        {{ busy ? '处理中…' : confirmText }}
      </button>
    </template>
  </AdminModal>
</template>
