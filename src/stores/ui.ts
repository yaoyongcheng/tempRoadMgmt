import { defineStore } from 'pinia'
import { ref } from 'vue'

/** 全局轻提示与 PWA 更新提示 */
export const useUiStore = defineStore('ui', () => {
  const message = ref('')
  let timer = 0

  const toast = (text: string): void => {
    message.value = text
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      message.value = ''
    }, 2200)
  }

  const updateReady = ref(false)
  const markUpdateReady = (): void => {
    updateReady.value = true
  }

  return { message, toast, updateReady, markUpdateReady }
})
