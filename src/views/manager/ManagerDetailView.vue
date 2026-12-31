<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { REJECT_PRESETS } from '@/types'
import type { AppStatus } from '@/types'
import { useMetaStore } from '@/stores/meta'
import { useOccupyStore } from '@/stores/occupy'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import { useApplyPdfExport } from '@/composables/useApplyPdfExport'
import { clearPrintIntent, hasPrintIntent, markPrintHandoffLanding } from '@/utils/printHandoff'
import AppShell from '@/components/shell/AppShell.vue'
import ApplyDetailSheet from '@/components/detail/ApplyDetailSheet.vue'
import BottomSheet from '@/components/ui/BottomSheet.vue'
import StateView from '@/components/ui/StateView.vue'

/**
 * 审批详情（片区经理 / 场保部）
 *
 * 与劳务端的「申请详情」是同一个页面：同样的地图抽屉、同样的占道信息汇总 / 申请内容 /
 * 审批记录。管理端只多两样东西 ——
 *   1. 底部操作条：驳回 / 通过（场保部通过即终审）；
 *   2. 抽屉里的「编辑本单」入口（只对管理人员有意义）。
 * 主体统一由 components/detail/ApplyDetailSheet.vue 渲染，避免两端各维护一套版面。
 *
 * 注意：详情页不再展示冲突信息（原「本单与 N 项申请重叠 / 查看冲突对比」已下线）。
 * 冲突数据仍由后端返回、仍用于审批列表的冲突标记与冲突对比页，只是这里不画。
 */
const route = useRoute()
const router = useRouter()
const meta = useMetaStore()
const occupy = useOccupyStore()
const ui = useUiStore()
const auth = useAuthStore()

const id = computed(() => String(route.params.id || ''))
const app = computed(() => occupy.find(id.value))
const rejecting = ref(false)
const opinion = ref('')
const loading = ref(true)
const loadError = ref('')
const busy = ref(false)
const preset = computed(() => meta.data.rejectPresets ?? REJECT_PRESETS)

/** 当前账号要处理的那一级：片区经理审「待审批」，场保部审「预审批」 */
const myStage = computed<AppStatus>(() => (auth.isAreaManager ? 'PENDING' : 'SITE_PENDING'))
const nodeName = computed(() => (auth.isAreaManager ? '片区经理' : '场保部'))
/**
 * 从占道总图的气泡进来：返回固定回总图（页面现场由 overviewView 快照还原），
 * 其余入口（列表 / 冲突对比）仍回审批列表。
 */
const fromMap = computed(() => route.query.from === 'map')
const backPath = computed(() => (fromMap.value ? '/map' : '/manager'))
const canAct = computed(() => {
  // 总图进入时以详情接口返回的 actions 为准：加载完成前不显示审核条，
  // 避免非绑定片区单据先按列表摘要兜底闪现审核按钮。
  if (fromMap.value && !app.value?.actions) return false
  return app.value?.actions?.canApprove ?? app.value?.status === myStage.value
})
const canEdit = computed(
  () =>
    app.value?.actions?.canEdit ??
    (auth.isManager &&
      (app.value?.status === 'PENDING' ||
        app.value?.status === 'SITE_PENDING' ||
        app.value?.status === 'APPROVED')),
)

/**
 * 导出 PDF：与劳务端申请详情同一份实现（composables/useApplyPdfExport）。
 * 导出内容是单据本身，与角色无关；管理端同样是右上角同一个按钮、同样的文案与提示。
 */
const { exporting, onExport } = useApplyPdfExport(app)

/** iOS 桌面图标 → Safari 交接（?print=1）：进入详情后自动打开 PDF 预览，用户再点「打印」 */
let printIntentDone = false

async function load(): Promise<void> {
  loading.value = true
  loadError.value = ''
  // 从占道总图气泡进入时不按片区拦截：任何片区经理都能查看单据详情
  const loaded = await occupy.loadDetail(id.value, undefined, fromMap.value)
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

async function pass(): Promise<void> {
  if (!app.value || busy.value) return
  busy.value = true
  try {
    await occupy.approve(app.value.id, '同意')
    ui.toast(auth.isAreaManager ? '已通过，等待场保部审批' : '已通过')
  } catch (error) {
    ui.toast(error instanceof ApiError ? error.message : '审批失败')
  } finally {
    busy.value = false
  }
}

async function confirmReject(): Promise<void> {
  if (!app.value || busy.value) return
  if (!opinion.value.trim()) {
    ui.toast('驳回必须填写意见')
    return
  }
  busy.value = true
  try {
    await occupy.reject(app.value.id, opinion.value.trim())
    rejecting.value = false
    opinion.value = ''
    ui.toast('已驳回')
  } catch (error) {
    ui.toast(error instanceof ApiError ? error.message : '驳回失败')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <AppShell v-if="!app" title="审批详情" :back="backPath" back-fixed>
    <StateView
      :loading="loading"
      :error="loadError"
      :empty="!loading && !loadError ? '没有这张单据' : ''"
      @retry="load"
    />
  </AppShell>

  <AppShell v-else title="审批详情" :back="backPath" back-fixed flush bare>
    <!-- 右上角：导出 PDF（与申请详情同一个按钮、同一套样式与交互） -->
    <template #right>
      <button type="button" class="topbar-btn" :disabled="exporting" @click="onExport">
        {{ exporting ? '导出中' : '导出PDF' }}
      </button>
    </template>

    <ApplyDetailSheet :app="app" :has-action="canAct">
      <!-- 单据头右侧：编辑入口（管理端专属），与状态角标同一行 -->
      <template #head-action>
        <button
          v-if="canEdit"
          type="button"
          class="text-btn"
          @click="router.push({ path: `/manager/edit/${app.id}`, query: fromMap ? { from: 'map' } : {} })"
        >
          编辑本单
        </button>
      </template>

      <!-- 冲突提示已按需求下线：详情页不再展示「与哪些申请重叠」与「查看冲突对比」入口。
           冲突数据本身照旧由后端随单据返回，审批列表里的冲突标记与冲突对比页不受影响。 -->
    </ApplyDetailSheet>

    <template v-if="canAct" #action>
      <div class="action-row">
        <button type="button" class="btn ghost danger" :disabled="busy" @click="rejecting = true">
          驳回
        </button>
        <button type="button" class="btn primary" :disabled="busy" @click="pass">
          {{ nodeName }}通过
        </button>
      </div>
    </template>

    <BottomSheet :open="rejecting" title="驳回意见" @close="rejecting = false">
      <div class="preset-row">
        <button
          v-for="item in preset"
          :key="item"
          type="button"
          @click="opinion = item"
        >
          {{ item }}
        </button>
      </div>
      <textarea v-model="opinion" rows="3" placeholder="请填写驳回意见" />
      <button type="button" class="btn danger block" :disabled="busy" @click="confirmReject">
        {{ busy ? '处理中…' : '确认驳回' }}
      </button>
    </BottomSheet>
  </AppShell>
</template>
