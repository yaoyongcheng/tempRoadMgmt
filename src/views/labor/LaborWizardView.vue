<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Application, FormValue } from '@/types'
import { useAuthStore } from '@/stores/auth'
import { useMapStore } from '@/stores/map'
import { useOccupyStore } from '@/stores/occupy'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import {
  PHONE_PATTERN,
  UNIT_SHORT_MAX,
  emptyLaborForm,
  formFromApp,
  limitUnitShort,
  step1Issue,
  step2Issue,
  stopIssue,
  withStopSummary,
} from '@/utils/form'
import { focusField } from '@/utils/fieldFocus'
import { nextDateISO, defaultShiftDate, shiftDateIssue, shiftCycleStarts, shiftCycleWindow, openTimeChoices } from '@/utils/time'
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

/**
 * 「一键新建」的来源单 id（详情页「一键新建」按钮带 `?copy=<id>` 过来）。
 *
 * 它只作模板：页面仍是「新建」，提交走 POST /applications 由后端重新取单号，
 * 来源单（已驳回）不参与任何写操作，因此原单号、状态、审批意见都原样保留。
 */
const copyId = computed(() => {
  if (editingId.value) return ''
  const raw = route.query.copy
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' ? value.trim() : ''
})

const editing = ref<Application | undefined>()

/**
 * 申请单位（四字展示名）兜底归一化：
 * 旧版本地草稿里没有 unitShort，或从历史单据带出的值过长时，统一补成不超过 4 个字的展示名
 * （优先草稿里已改的值 → 单据/草稿原本的申请单位 → 账号维护的四字别名 → 单位全称截前 4 个字）。
 */
function withLaborUnitShort(base: FormValue): FormValue {
  const existing = (base.unitShort ?? '').trim()
  // 通用分包账号：申请单位为默认不回填字段之一，空值不能用账号资料兜底填回
  const fallback = auth.isGeneralSubcontractor
    ? ''
    : (base.applicantUnit ?? '').trim() ||
      (auth.profile.unitShort ?? '').trim() ||
      (auth.profile.unit ?? '').trim()
  const unitShort = limitUnitShort(existing || fallback)
  // 旧草稿没有 districtId 字段：统一补 null，保证类型与模板判断一致
  const normalized: FormValue = { ...base, districtId: base.districtId ?? null }
  return normalized.unitShort === unitShort ? normalized : { ...normalized, unitShort }
}

/**
 * 新建单的申请时段默认选中当天所处的周期（见 defaultShiftDate）：
 * 过了当天 0 点选第二个 tab（今天 18:00 起的周期），未过 0 点选第一个。
 * 占道位置、占道时段仍然留空，由用户自己选。
 *
 * 草稿里的日期若已经过期（早于最早可选周期），
 * 也改落到这个默认周期上，免得用户在一个已经关闭的周期上继续填。
 */
function initialForm(): FormValue {
  const blankIdentity = auth.isGeneralSubcontractor
  const saved = withLaborUnitShort(
    occupy.draft && !occupy.draft.editingId
      ? occupy.draft.form
      : emptyLaborForm(auth.profile, new Date(), { blankIdentity }),
  )
  const fallback = defaultShiftDate()
  const issue = saved.date ? shiftDateIssue(saved.date) : null
  if (issue) {
    return {
      ...saved,
      date: fallback,
      endDate: fallback ? nextDateISO(fallback) : '',
      startTime: '',
      endTime: '',
    }
  }
  if (!saved.date && fallback) {
    return { ...saved, date: fallback, endDate: nextDateISO(fallback) }
  }
  return saved
}

const form = ref<FormValue | null>(editingId.value || copyId.value ? null : initialForm())
const loading = ref(Boolean(editingId.value || copyId.value))
const loadError = ref('')
const busy = ref(false)

const ready = computed(() => Boolean(form.value))

/**
 * 把已驳回单据转成「新单」的表单值（一键新建的回填）。
 *
 * 除申请时段外原样照抄：路段与车辆、原因、安全措施、单位/联系人/电话、用途、备注。
 * 申请时段不能直接抄旧周期——驳回单的周期通常已经过去，后端会以「申请时段已关闭」拒绝，
 * 所以按原钟点找「最近一个还提交得了的周期」：旧周期仍开放且这些钟点没过就保留原日期，
 * 否则顺延到第一个装得下这些钟点的周期。用户进页面后仍可继续改。
 */
function copyForm(source: Application): FormValue {
  const base = withLaborUnitShort(formFromApp(source))
  const keepTimes = [
    base.startTime,
    ...base.segments.flatMap((seg) => (seg.stops ?? []).map((stop) => stop.startTime)),
  ].filter(Boolean)
  const fits = (date: string): boolean => {
    if (!date || shiftDateIssue(date)) return false
    const win = shiftCycleWindow(date)
    const starts = openTimeChoices(win, 0, win.endOffset - 1)
    return keepTimes.every((hm) => starts.some((item) => item.value === hm))
  }
  const date = fits(base.date) ? base.date : (shiftCycleStarts().find(fits) ?? defaultShiftDate())
  return { ...base, date, endDate: date ? nextDateISO(date) : base.endDate }
}

onMounted(async () => {
  // 占道区域以管理台「划片区管理」最新划分为准（同浏览器切过管理台时 store 可能是旧数据）
  void map.loadDistricts(true)
  // 一键新建：先按模板单回填，再走和「新建」完全一致的保存/提交（POST，生成新单号）
  if (copyId.value) {
    loading.value = true
    loadError.value = ''
    const source = await occupy.loadDetail(copyId.value, 'MINE')
    loading.value = false
    if (!source) {
      loadError.value = occupy.error || '没有这张单据'
      return
    }
    if (source.status !== 'REJECTED') {
      loadError.value = '只有已驳回的申请可以一键新建'
      return
    }
    form.value = copyForm(source)
    return
  }
  if (!editingId.value) return
  loading.value = true
  loadError.value = ''
  const loaded = await occupy.loadDetail(editingId.value, 'MINE')
  loading.value = false
  if (!loaded) {
    loadError.value = occupy.error || '没有这张单据'
    return
  }
  // 已驳回单不再原地改：原单要作为驳回留痕保留，再申请走「一键新建」
  if (loaded.status !== 'DRAFT') {
    loadError.value = '这张单据不能在这里修改，已驳回的申请请用「一键新建」'
    return
  }
  editing.value = loaded
  const draft = occupy.draft
  // 占道时段段由用户选的日期决定，不再按车辆时间反推；草稿里当日改单的原地保留
  form.value = withLaborUnitShort(draft && draft.editingId === editingId.value ? draft.form : formFromApp(loaded))
})

watch(
  form,
  (value) => {
    if (value) occupy.setDraft({ editingId: editingId.value, form: value })
  },
  // immediate：初始表单里的默认申请时段也要立刻写进草稿 —— 选段页读的是草稿，
  // 不写的话它会以为「还没选时段」，一进去就把人退回新建页
  { deep: true, immediate: true },
)

function messageOf(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback
}

async function saveDraft(): Promise<void> {
  if (!form.value || busy.value) return
  // 申请单位在页面第一行：先于「申请时段」「占道位置」按页面从上到下校验
  const unitShort = (form.value.unitShort ?? '').trim()
  if (!unitShort) {
    ui.toast('请填写申请单位')
    focusField('unit')
    return
  }
  if (Array.from(unitShort).length > UNIT_SHORT_MAX) {
    ui.toast(`申请单位最多 ${UNIT_SHORT_MAX} 个字`)
    focusField('unit')
    return
  }
  if (!form.value.contact.trim()) {
    ui.toast('请填写联系人')
    focusField('contact')
    return
  }
  if (!form.value.phone.trim()) {
    ui.toast('请填写联系电话')
    focusField('phone')
    return
  }
  if (!PHONE_PATTERN.test(form.value.phone.trim())) {
    ui.toast('联系电话格式不正确')
    focusField('phone')
    return
  }
  // 「申请时段」「占道位置」必须自己选：缺任何一项，后端都会拒绝存草稿，
  // 这里先按表单从上到下的顺序给出能看懂的提示
  const shiftIssue = form.value.date ? shiftDateIssue(form.value.date) : '请选择申请时段'
  if (shiftIssue) {
    ui.toast(shiftIssue)
    focusField('time')
    return
  }
  if (!form.value.districtId) {
    ui.toast('请选择占道区域')
    focusField('district')
    return
  }
  if (!form.value.segments.length) {
    ui.toast('请先在「占道位置」选择道路')
    focusField('segment')
    return
  }
  busy.value = true
  try {
    await occupy.saveLaborDraft(
      withStopSummary({ ...form.value, endDate: nextDateISO(form.value.date) }),
      editingId.value,
    )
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
  // 提交前先把车辆汇总回单据级字段：占道时段 = 所有车辆最早开始 ~ 最晚结束，
  // 占道类型跟着车辆全/半幅走（与设计稿一致，避免页面上显示的和提交的不是一份东西）
  const next = withStopSummary({ ...form.value, endDate: nextDateISO(form.value.date) })
  // 顺序与表单一致：申请时段 → 占道区域 → 占道位置
  const shiftIssue = next.date ? shiftDateIssue(next.date) : '请选择申请时段'
  if (shiftIssue) {
    ui.toast(shiftIssue)
    focusField('time')
    return
  }
  if (!next.districtId) {
    ui.toast('请选择占道区域')
    focusField('district')
    return
  }
  // 顺序与设计稿一致：先车辆与时段，再申请信息、占道位置
  const issue =
    stopIssue(next) ||
    step1Issue(next, {
      requireReason: true,
      requireSafety: true,
      requireOccupy: false,
      requireSlot: true,
      requireUnitShort: true,
      requireDistrict: true,
    }) ||
    step2Issue(next, map.features, { requirePurpose: false })
  if (issue) {
    ui.toast(issue.message)
    focusField(issue.field)
    return
  }
  busy.value = true
  try {
    const saved = await occupy.submitLabor(next, editingId.value)
    ui.toast('已提交，等待片区经理审批')
    router.replace(`/labor/app/${saved.id}`)
  } catch (error) {
    // 后端会返回业务规则文案（日期非当天、半占限制等）
    ui.toast(messageOf(error, '提交失败，请稍后重试'))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <AppShell :title="editingId ? '继续填写' : '新建占道申请'" back="/labor" back-fixed>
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
      @update:value="form = $event"
      @pick="router.push('/labor/pick')"
    />

    <template #action>
      <button type="button" class="btn ghost" :disabled="busy || !ready" @click="saveDraft">
        保存草稿
      </button>
      <button type="button" class="btn primary" :disabled="busy || !ready" @click="submit">
        {{ busy ? '提交中…' : '提交' }}
      </button>
    </template>
  </AppShell>
</template>
