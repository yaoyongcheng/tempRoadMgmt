<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { launchAdminMapEditor } from '@/api/admin'
import { adminErrorText } from '@/utils/adminFormat'
import { resolveEditorEntry, saveEditorSession } from '@/utils/mapEditor'
import AppIcon from '@/components/ui/AppIcon.vue'

/**
 * 地图编辑器免登录桥接页（新标签页打开，不入管理台菜单）。
 *
 * 流程：向管理台后端换取编辑器会话 → 写入编辑器读取的 localStorage 键 →
 * 同源跳转 /map-editor/map-locator（后端代理的编辑器站点），编辑器启动时即已登录。
 * 凭据只保存在服务端，浏览器拿到的仅是编辑器临时令牌。
 */
const loading = ref(true)
const errorText = ref('')

async function enterEditor(): Promise<void> {
  loading.value = true
  errorText.value = ''
  try {
    const session = await launchAdminMapEditor()
    saveEditorSession(session)
    window.location.replace(resolveEditorEntry(session.entry))
  } catch (error) {
    errorText.value = adminErrorText(error, '进入地图编辑器失败，请稍后重试')
    loading.value = false
  }
}

onMounted(() => {
  void enterEditor()
})
</script>

<template>
  <main class="editor-sso">
    <section class="editor-sso-card">
      <div class="editor-sso-icon">
        <AppIcon name="map" :size="26" />
      </div>
      <h1 class="editor-sso-title">工地数字地图管理云平台</h1>
      <p class="editor-sso-sub">地图编辑器 · 自动登录并直达「地图及定位管理 / 地图列表」</p>

      <div v-if="loading" class="editor-sso-state">
        <span class="editor-sso-spinner" aria-hidden="true"></span>
        <span>正在为您自动登录，请稍候…</span>
      </div>

      <template v-else>
        <div class="editor-sso-error" role="alert">
          <AppIcon name="warn" :size="16" />
          <span>{{ errorText || '进入地图编辑器失败，请稍后重试' }}</span>
        </div>
        <div class="editor-sso-actions">
          <button type="button" class="admin-btn primary" @click="enterEditor">
            <AppIcon name="refresh" :size="15" />
            重试
          </button>
          <a class="admin-btn" href="#/admin/maps">返回地图管理</a>
        </div>
      </template>
    </section>
  </main>
</template>
