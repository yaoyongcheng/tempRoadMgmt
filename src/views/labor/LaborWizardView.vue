<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Application, FormValue } from '@/types'
import { useAuthStore } from '@/stores/auth'
import { useMapStore } from '@/stores/map'
import { useOccupyStore } from '@/stores/occupy'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import { emptyLaborForm, formFromApp, safetyIssue, step1Issue, step2Issue } from '@/utils/form'
import { focusField } from '@/utils/fieldFocus'
import { isPastDeadline, tomorrowISO } from '@/utils/time'
import AppShell from '@/components/shell/AppShell.vue'
import OccupyForm from '@/components/form/OccupyForm.vue'
import StateView from '@/components/ui/StateView.vue'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const map = useMapStore()
const occupy = useOccupyStore()
const ui = useUiStore()

const editingId = computed(() => (typeof route.params.id === 'string' ? route.params.id : undefined))
const editing = ref<Application | undefined>()
const form = ref<FormValue | null>(
  editingId.value
    ? null
    : occupy.draft && !occupy.draft.editingId
      ? occupy.draft.form
      : emptyLaborForm(auth.profile),
)
const loading = ref(Boolean(editingId.value))
const loadError = ref('')
const busy = ref(false)

const ready = computed(() => Boolean(form.value))

onMounted(async () => {
  if (!editingId.value) return
  loading.value = true
  loadError.value = ''
  const loaded = await occupy.loadDetail(editingId.value)
  loading.value = false
  if (!loaded) {
    loadError.value = occupy.error || '没有这张单据'
    return
  }
  editing.value = loaded
  const draft = occupy.draft
  form.value =
    draft && draft.editingId === editingId.value ? draft.form : formFromApp(loaded)
})

watch(
  form,
  (value) => {
    if (value) occupy.setDraft({ editingId: editingId.value, form: value })
  },
  { deep: true },
)

function leave(): void {
  occupy.setDraft(null)
  router.push('/labor')
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback
}

async function saveDraft(): Promise<void> {
  if (!form.value || busy.value) return
  busy.value = true
  try {
    const next = editingId.value ? form.value : { ...form.value, date: tomorrowISO() }
    await occupy.saveLaborDraft(next, editingId.value)
    ui.toast('已保存草稿')
    router.push('/labor')
  } catch (error) {
    ui.toast(messageOf(error, '保存草稿失败'))
  } finally {
    busy.value = false
  }
}

async function submit(): Promise<void> {
  if (!form.value || busy.value) return
  if (!editingId.value && isPastDeadline()) {
    ui.toast('今日申请已截止，请线下与场保部沟通')
    return
  }
  const next = editingId.value ? form.value : { ...form.value, date: tomorrowISO() }
  if (next.segments.length > 1) {
    ui.toast('一次只能选择一段路')
    focusField('segment')
    return
  }
  // 按表单从上到下报错：基本信息 → 占道位置 → 安全措施
  const issue =
    step1Issue(next, { requireReason: false, requireSafety: false, requireOccupy: false }) ||
    step2Issue(next, map.features, { requirePurpose: false }) ||
    safetyIssue(next)
  if (issue) {
    ui.toast(issue.message)
    focusField(issue.field)
    return
  }
  busy.value = true
  try {
    const saved = await occupy.submitLabor(next, editingId.value)
    ui.toast('已提交，等待场保部审批')
    router.replace(`/labor/app/${saved.id}`)
  } catch (error) {
    // 后端会返回业务规则文案（截止、日期非次日、半占限制等）
    ui.toast(messageOf(error, '提交失败，请稍后重试'))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <AppShell :title="editingId ? '修改后重提' : '新建占道申请'" back="/labor">
    <StateView
      v-if="loading || loadError || !ready"
      :loading="loading"
      :error="loadError"
      :empty="!loading && !loadError ? '没有这张单据' : ''"
      @retry="() => router.go(0)"
    />

    <OccupyForm
      v-else-if="form"
      :value="form"
      with-map
      lock-date
      date-hint="仅可申请次日"
      @update:value="form = $event"
      @pick="router.push('/labor/pick')"
    />
    <p v-if="ready" class="hint">
      提交时间截止到当日 15:30；占道位置在地图上点选，冲突不阻断提交，由场保部在协调会上统一处理。
    </p>

    <template #action>
      <button type="button" class="btn ghost" :disabled="busy || !ready" @click="saveDraft">
        保存草稿
      </button>
      <button type="button" class="btn ghost" :disabled="busy" @click="leave">取消</button>
      <button type="button" class="btn primary" :disabled="busy || !ready" @click="submit">
        {{ busy ? '提交中…' : '提交' }}
      </button>
    </template>
  </AppShell>
</template>
