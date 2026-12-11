<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { FormValue } from '@/types'
import { useMapStore } from '@/stores/map'
import { useOccupyStore } from '@/stores/occupy'
import { useUiStore } from '@/stores/ui'
import { detectFormConflicts } from '@/utils/conflict'
import { ApiError } from '@/api/http'
import { formFromApp, step1Issue, step2Issue, vehicleBindingIssue } from '@/utils/form'
import { focusField } from '@/utils/fieldFocus'
import { applyPeriodText, occupySpanText } from '@/utils/time'
import { useMetaStore } from '@/stores/meta'
import type { SafetyMeasure } from '@/types'
import AppShell from '@/components/shell/AppShell.vue'
import OccupyForm from '@/components/form/OccupyForm.vue'
import SegmentPicker from '@/components/form/SegmentPicker.vue'
import BottomSheet from '@/components/ui/BottomSheet.vue'
import StateView from '@/components/ui/StateView.vue'

const route = useRoute()
const router = useRouter()
const map = useMapStore()
const occupy = useOccupyStore()
const ui = useUiStore()
const meta = useMetaStore()

const id = computed(() => String(route.params.id || ''))
const app = computed(() => occupy.find(id.value))
const intent = computed(() => route.query.intent === 'pass')
const focus = computed(() => String(route.query.focus || ''))
/**
 * scope=map：从占道总图气泡里的「修改占道」进来。
 * 这条入口只允许改占道位置、申请原因、安全措施——审批结论看的是单位与时段，
 * 在总图上顺手改掉会让审批依据和结论对不上；后端 lockMapScopedFields 同口径锁字段。
 */
const mapScope = computed(() => String(route.query.scope || '') === 'map')

const form = ref<FormValue | null>(null)

const periodText = computed(() =>
  form.value
    ? applyPeriodText({
        date: form.value.date,
        endDate: form.value.endDate,
        startTime: form.value.startTime,
      })
    : '',
)
const occupyTimeText = computed(() =>
  form.value
    ? occupySpanText({
        date: form.value.date,
        endDate: form.value.endDate,
        startTime: form.value.startTime,
        endTime: form.value.endTime,
      })
    : '',
)

const note = ref('')
const ask = ref<boolean | null>(null)
const loading = ref(true)
const loadError = ref('')
const busy = ref(false)

// 冲突要跟「当天所有开放单据」比，包含 ensureDayDetails 拉进详情缓存、但不在当前列表里的单
const conflicts = computed(() =>
  form.value ? detectFormConflicts(form.value, occupy.cachedApps, id.value) : [],
)

onMounted(async () => {
  loading.value = true
  loadError.value = ''
  const loaded = await occupy.loadDetail(id.value)
  if (!loaded) {
    loading.value = false
    loadError.value = occupy.error || '没有这张单据'
    return
  }
  form.value = formFromApp(loaded)
  note.value = loaded.approval?.adjustNote || ''
  // 冲突提示需要同一天其它单据的路段与时段，摘要里没有，先补详情
  await occupy.ensureDayDetails(loaded.date)
  loading.value = false
  if (!focus.value) return
  await nextTick()
  const target = focus.value === 'map' ? 'edit-map' : 'edit-time'
  document.getElementById(target)?.scrollIntoView({ block: 'start' })
})

async function save(asked: boolean, force = false): Promise<void> {
  const item = app.value
  const value = form.value
  if (!item || !value || busy.value) return
  // 总图入口不改状态：即使调用方传了 pass 也不放行
  const pass = mapScope.value ? false : asked
  const issue = step1Issue(value) || step2Issue(value, map.features) || vehicleBindingIssue(value)
  if (issue) {
    ui.toast(issue.message)
    focusField(issue.field)
    return
  }
  if (pass && !note.value.trim()) {
    ui.toast('请填写调整说明，分包端会看到')
    focusField('note')
    return
  }
  if (!force && conflicts.value.length) {
    ask.value = pass
    return
  }
  busy.value = true
  try {
    await occupy.saveManagerEdit(item.id, value, {
      pass,
      adjustNote: note.value,
      scope: mapScope.value ? 'MAP' : undefined,
    })
    ui.toast(
      mapScope.value
        ? '已保存占道位置与申请内容'
        : pass
          ? '已修改并通过，分包端可见调整说明'
          : '修改已保存',
    )
    router.replace(`/manager/app/${item.id}`)
  } catch (error) {
    ui.toast(error instanceof ApiError ? error.message : '保存失败')
  } finally {
    busy.value = false
  }
}

function confirmSave(): void {
  const pass = ask.value === true
  ask.value = null
  void save(pass, true)
}

/** 总图改单里的安全措施多选（完整编辑由 OccupyForm 负责） */
function toggleSafety(measure: SafetyMeasure): void {
  const value = form.value
  if (!value) return
  const on = value.safety.includes(measure)
  form.value = {
    ...value,
    safety: on ? value.safety.filter((item) => item !== measure) : [...value.safety, measure],
  }
}
</script>

<template>
  <AppShell v-if="!app || !form" title="编辑本单" back="/manager">
    <StateView
      :loading="loading"
      :error="loadError"
      :empty="!loading && !loadError ? '没有这张单据' : ''"
      @retry="() => router.go(0)"
    />
  </AppShell>

  <AppShell
    v-else
    :title="mapScope ? '修改占道' : intent ? '修改后通过' : '编辑本单'"
    :back="`/manager/app/${app.id}`"
  >
    <p class="hint">
      <template v-if="mapScope">
        {{ app.code }} · 只可改占道位置、申请原因和安全措施；申请单位、时段与审批状态不可改。
      </template>
      <template v-else>
        {{ app.code }} · 可改时段、类型、用途、车辆、安全措施和路段。保存后分包端详情同步更新。
      </template>
    </p>

    <!-- 总图改单：只读展示单位与时段，避免顺手改掉审批依据 -->
    <div v-if="mapScope" class="form-sheet">
      <div class="form-row">
        <span>申请单位</span>
        <b class="field-lock">{{ form.applicantUnit || '—' }}</b>
      </div>
      <div class="form-row">
        <span>联系人</span>
        <b class="field-lock">{{ form.contact || '—' }} {{ form.phone }}</b>
      </div>
      <div class="form-row">
        <span>申请时段</span>
        <b class="field-lock">{{ periodText }}</b>
      </div>
      <div class="form-row">
        <span>占道时间</span>
        <b class="field-lock">{{ occupyTimeText }}</b>
      </div>
      <label class="form-row stack" data-field="reason">
        <span><i>*</i>申请原因</span>
        <textarea
          rows="3"
          :value="form.reason"
          placeholder="请填写申请原因"
          @input="form = { ...form, reason: ($event.target as HTMLTextAreaElement).value }"
        />
      </label>
      <div class="form-block" data-field="safety">
        <span><i>*</i>安全措施</span>
        <div class="check-grid">
          <button
            v-for="item in meta.data.safetyMeasures"
            :key="item"
            type="button"
            class="check"
            :class="{ on: form.safety.includes(item as SafetyMeasure) }"
            :aria-pressed="form.safety.includes(item as SafetyMeasure)"
            @click="toggleSafety(item as SafetyMeasure)"
          >
            {{ item }}
          </button>
        </div>
      </div>
    </div>

    <div v-else id="edit-time">
      <OccupyForm
        :value="form"
        lock-date
        date-hint="本单日期不可改"
        @update:value="form = $event"
      />
    </div>

    <h3 class="section">占道位置</h3>
    <div id="edit-map" class="edit-map">
      <SegmentPicker
        :value="form"
        :conflicts="conflicts"
        map-height="240px"
        @update:value="form = $event"
      />
    </div>

    <label v-if="!mapScope" class="field" data-field="note">
      <span>调整说明{{ intent ? '（分包端可见）' : '' }}</span>
      <textarea
        v-model="note"
        rows="3"
        placeholder="例如：协调会将结束时间提前到 11:30"
      />
    </label>

    <template #action>
      <button
        type="button"
        :class="mapScope ? 'btn primary' : 'btn ghost'"
        :disabled="busy"
        @click="save(false)"
      >
        {{ busy ? '保存中…' : '保存修改' }}
      </button>
      <button
        v-if="!mapScope"
        type="button"
        class="btn primary"
        :disabled="busy"
        @click="save(true)"
      >
        修改后通过
      </button>
    </template>

    <BottomSheet :open="ask !== null" title="仍有冲突" @close="ask = null">
      <p>修改后仍与 {{ conflicts.length }} 项申请重叠。冲突不禁止保存，请确认已在会上沟通。</p>
      <p v-for="hit in conflicts" :key="`${hit.otherId}-${hit.featureId}`" class="hint">
        {{ hit.otherUnit }} {{ hit.otherTime }} {{ hit.otherPurpose }} · 重叠 {{ hit.overlapMin }} 分钟
      </p>
      <button type="button" class="btn primary block" :disabled="busy" @click="confirmSave">仍然保存</button>
    </BottomSheet>
  </AppShell>
</template>
