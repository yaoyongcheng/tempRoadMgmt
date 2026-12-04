<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { FormValue } from '@/types'
import { useMapStore } from '@/stores/map'
import { useOccupyStore } from '@/stores/occupy'
import { useUiStore } from '@/stores/ui'
import { detectFormConflicts } from '@/utils/conflict'
import { ApiError } from '@/api/http'
import { formFromApp, step1Issue, step2Issue } from '@/utils/form'
import { focusField } from '@/utils/fieldFocus'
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

const id = computed(() => String(route.params.id || ''))
const app = computed(() => occupy.find(id.value))
const intent = computed(() => route.query.intent === 'pass')
const focus = computed(() => String(route.query.focus || ''))

const form = ref<FormValue | null>(null)
const note = ref('')
const ask = ref<boolean | null>(null)
const loading = ref(true)
const loadError = ref('')
const busy = ref(false)

const conflicts = computed(() =>
  form.value ? detectFormConflicts(form.value, occupy.apps, id.value) : [],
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

async function save(pass: boolean, force = false): Promise<void> {
  const item = app.value
  const value = form.value
  if (!item || !value || busy.value) return
  const issue = step1Issue(value) || step2Issue(value, map.features)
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
    await occupy.saveManagerEdit(item.id, value, { pass, adjustNote: note.value })
    ui.toast(pass ? '已修改并通过，分包端可见调整说明' : '修改已保存')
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

  <AppShell v-else :title="intent ? '修改后通过' : '编辑本单'" :back="`/manager/app/${app.id}`">
    <p class="hint">
      {{ app.code }} · 可改时段、类型、用途、车辆、安全措施和路段。保存后分包端详情同步更新。
    </p>

    <div id="edit-time">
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

    <label class="field" data-field="note">
      <span>调整说明{{ intent ? '（分包端可见）' : '' }}</span>
      <textarea
        v-model="note"
        rows="3"
        placeholder="例如：协调会将结束时间提前到 11:30"
      />
    </label>

    <template #action>
      <button type="button" class="btn ghost" :disabled="busy" @click="save(false)">保存修改</button>
      <button type="button" class="btn primary" :disabled="busy" @click="save(true)">修改后通过</button>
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
