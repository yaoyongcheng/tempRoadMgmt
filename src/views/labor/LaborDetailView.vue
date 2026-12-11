<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useOccupyStore } from '@/stores/occupy'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import { useApplyPdfExport } from '@/composables/useApplyPdfExport'
import AppShell from '@/components/shell/AppShell.vue'
import ApplyDetailSheet from '@/components/detail/ApplyDetailSheet.vue'
import StateView from '@/components/ui/StateView.vue'

/**
 * 申请详情（劳务端）
 *
 * 主体（地图 + 信息抽屉 + 三块内容）在 `components/detail/ApplyDetailSheet.vue`，
 * 管理端的「审批详情」用的是同一份，只是底部操作条不同。
 * 这里只负责数据加载、导出 PDF 与撤回 / 重提 / 继续填写这几个劳务侧动作。
 */
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const occupy = useOccupyStore()
const ui = useUiStore()

const id = computed(() => String(route.params.id || ''))
const app = computed(() => occupy.find(id.value))
const loading = ref(true)
const loadError = ref('')
const busy = ref(false)
const mine = computed(() => app.value?.ownerId === auth.profile.id)

/** 底部操作：待审批可撤回、驳回可修改重提、草稿可继续填写；已审批等其他状态无操作 */
const action = computed<'withdraw' | 'edit' | 'continue' | null>(() => {
  const item = app.value
  if (!item || !mine.value) return null
  if (item.status === 'PENDING') return 'withdraw'
  if (item.status === 'REJECTED') return 'edit'
  if (item.status === 'DRAFT') return 'continue'
  return null
})

/* ------------------------------ 导出 PDF ------------------------------ */

/** 导出与审批详情共用（composables/useApplyPdfExport），两端文案、文件名、提示一致；
 *  劳务端不出「申请单位」（只看自己提交的单） */
const { exporting, onExport } = useApplyPdfExport(app, { showUnit: false })

async function load(): Promise<void> {
  loading.value = true
  loadError.value = ''
  // 劳务按 MINE 收口；管理人员不传，后端按角色放行（否则列表有、详情 403）
  const loaded = await occupy.loadDetail(id.value, auth.isApprover ? undefined : 'MINE')
  loading.value = false
  if (!loaded) loadError.value = occupy.error || '没有这张单据'
}

onMounted(() => {
  void load()
})

async function withdraw(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await occupy.withdraw(id.value)
    ui.toast('已撤回申请')
    router.push('/labor')
  } catch (error) {
    ui.toast(error instanceof ApiError ? error.message : '撤回失败')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <AppShell v-if="!app" title="申请详情" back="/labor" back-fixed>
    <StateView
      :loading="loading"
      :error="loadError"
      :empty="!loading && !loadError ? '没有这张单据' : ''"
      @retry="load"
    />
  </AppShell>

  <AppShell v-else title="申请详情" back="/labor" back-fixed flush bare>
    <template #right>
      <button type="button" class="topbar-btn" :disabled="exporting" @click="onExport">
        {{ exporting ? '导出中' : '导出PDF' }}
      </button>
    </template>

    <!-- 劳务端：气泡与「申请内容」都不出现申请单位（只看自己提交的单） -->
    <ApplyDetailSheet :app="app" :has-action="Boolean(action)" :show-unit="false" />

    <template v-if="action" #action>
      <template v-if="action === 'withdraw'">
        <button type="button" class="btn ghost" :disabled="busy" @click="withdraw">撤回申请</button>
      </template>
      <template v-else-if="action === 'edit'">
        <button type="button" class="btn primary" @click="router.push(`/labor/edit/${app.id}`)">
          修改后重提
        </button>
      </template>
      <template v-else-if="action === 'continue'">
        <button type="button" class="btn primary" @click="router.push(`/labor/edit/${app.id}`)">
          继续填写
        </button>
      </template>
    </template>
  </AppShell>
</template>
