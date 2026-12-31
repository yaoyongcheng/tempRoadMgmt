<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useOccupyStore } from '@/stores/occupy'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import { useApplyPdfExport } from '@/composables/useApplyPdfExport'
import { clearPrintIntent, hasPrintIntent, markPrintHandoffLanding } from '@/utils/printHandoff'
import AppShell from '@/components/shell/AppShell.vue'
import ApplyDetailSheet from '@/components/detail/ApplyDetailSheet.vue'
import StateView from '@/components/ui/StateView.vue'

/**
 * 申请详情（劳务端）
 *
 * 主体（地图 + 信息抽屉 + 三块内容）在 `components/detail/ApplyDetailSheet.vue`，
 * 管理端的「审批详情」用的是同一份，只是底部操作条不同。
 * 这里只负责数据加载、导出 PDF 与撤回 / 重提 / 继续填写这几个劳务侧动作。
 *
 * 从占道总图气泡进入（from=map）：劳务分包可查看任意待审批 / 预审批 / 已审批单据，
 * 但仅查看详情、不展示任何编辑 / 操作入口；通用分包始终不展示撤回按钮（后端同步禁止）。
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
/** 从占道总图气泡进入：只读查看详情，不提供编辑 / 操作 */
const fromMap = computed(() => route.query.from === 'map')
/** 返回路径：总图进入回总图，其余回劳务申请列表 */
const backPath = computed(() => (fromMap.value ? '/map' : '/labor'))

/**
 * 底部操作：待审批可撤回、驳回可「一键新建」、草稿可继续填写；已审批等其他状态无操作。
 *
 * 已驳回**不再**原地改单重提：那张单要作为驳回留痕完整保留（单号、状态、审批意见都不动），
 * 需要再申请时以它为模板生成一份新单据（新单号、新建时间），见 copyToNew()。
 */
const action = computed<'withdraw' | 'copy' | 'continue' | null>(() => {
  // 总图只读详情：不展示任何操作
  if (fromMap.value) return null
  const item = app.value
  if (!item || !mine.value) return null
  // 以后端动作标志为准（已包含归属、状态与通用分包禁用撤回规则）
  if (item.actions) {
    if (item.actions.canWithdraw) return 'withdraw'
    if (item.actions.canResubmit) return 'copy'
    if (item.actions.canContinue) return 'continue'
    return null
  }
  if (item.status === 'PENDING') return auth.isGeneralSubcontractor ? null : 'withdraw'
  if (item.status === 'REJECTED') return 'copy'
  if (item.status === 'DRAFT') return 'continue'
  return null
})

/* ------------------------------ 导出 PDF ------------------------------ */

/** 导出与审批详情共用（composables/useApplyPdfExport），两端文案、文件名、提示一致；
 *  劳务端表单不单列「申请单位」（只看自己提交的单），地图气泡仍带单位四字别名 */
const { exporting, onExport } = useApplyPdfExport(app, { showUnit: false })

/** iOS 桌面图标 → Safari 交接（?print=1）：进入详情后自动打开 PDF 预览，用户再点「打印」 */
let printIntentDone = false

async function load(): Promise<void> {
  loading.value = true
  loadError.value = ''
  // 普通入口劳务按 MINE 收口；从总图气泡进入时传 from=map，
  // 后端允许劳务只读查看总图上的开放单据（待审批 / 预审批 / 已审批）
  const loaded = fromMap.value
    ? await occupy.loadDetail(id.value, undefined, true)
    : await occupy.loadDetail(id.value, auth.isApprover ? undefined : 'MINE')
  loading.value = false
  if (!loaded) {
    loadError.value = occupy.error || '没有这张单据'
    return
  }
  if (!printIntentDone && hasPrintIntent(route)) {
    printIntentDone = true
    markPrintHandoffLanding()
    clearPrintIntent(route, router.replace)
    await onExport()
  }
}

onMounted(() => {
  void load()
})

async function withdraw(): Promise<void> {
  if (busy.value) return
  // 前端兜底：通用分包人员不能撤回任何申请（正常入口已隐藏按钮）
  if (auth.isGeneralSubcontractor) {
    ui.toast('通用分包人员不能撤回申请')
    return
  }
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

/**
 * 一键新建：以当前已驳回单据为模板，去「新建占道申请」页生成一份**新单据**。
 *
 * 只带单号过去（`?copy=<id>`），由新建页自己去拉详情回填；这里不做任何写操作，
 * 原单据因此不会被覆盖：新单走 POST /applications，单号由后端业务序号重新生成。
 */
function copyToNew(): void {
  if (!app.value) return
  void router.push({ name: 'labor-new', query: { copy: app.value.id } })
}
</script>

<template>
  <AppShell v-if="!app" title="申请详情" :back="backPath" back-fixed>
    <StateView
      :loading="loading"
      :error="loadError"
      :empty="!loading && !loadError ? '没有这张单据' : ''"
      @retry="load"
    />
  </AppShell>

  <AppShell v-else title="申请详情" :back="backPath" back-fixed flush bare>
    <template #right>
      <button type="button" class="topbar-btn" :disabled="exporting" @click="onExport">
        {{ exporting ? '导出中' : '导出PDF' }}
      </button>
    </template>

    <!-- 劳务端自己的单不重复显示申请单位行；地图气泡始终带申请单位，从总图查看任意单据时申请内容行也展示 -->
    <ApplyDetailSheet :app="app" :has-action="Boolean(action)" :show-unit="fromMap" bubble-unit />

    <template v-if="action" #action>
      <template v-if="action === 'withdraw'">
        <button type="button" class="btn ghost" :disabled="busy" @click="withdraw">撤回申请</button>
      </template>
      <template v-else-if="action === 'copy'">
        <button type="button" class="btn primary" @click="copyToNew">一键新建</button>
      </template>
      <template v-else-if="action === 'continue'">
        <button type="button" class="btn primary" @click="router.push(`/labor/edit/${app.id}`)">
          继续填写
        </button>
      </template>
    </template>
  </AppShell>
</template>
