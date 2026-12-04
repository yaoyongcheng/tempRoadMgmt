<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import type { FormValue } from '@/types'
import { useAuthStore } from '@/stores/auth'
import { useMapStore } from '@/stores/map'
import { useOccupyStore } from '@/stores/occupy'
import { emptyLaborForm } from '@/utils/form'
import { roadLengthM } from '@/utils/format'
import AppShell from '@/components/shell/AppShell.vue'
import SegmentPicker from '@/components/form/SegmentPicker.vue'

/**
 * 全屏选路段
 *
 * 劳务端一次申请只占一段路，所以这里点路即选中整段，底部只切换全占 / 半占。
 * 选择结果写回 draft，返回时新建页从 draft 恢复，不会丢已填内容。
 */
const router = useRouter()
const auth = useAuthStore()
const map = useMapStore()
const occupy = useOccupyStore()

const editingId = computed(() => occupy.draft?.editingId)
const form = computed<FormValue>(
  () => occupy.draft?.form ?? emptyLaborForm(auth.profile),
)
const back = computed(() => (editingId.value ? `/labor/edit/${editingId.value}` : '/labor/new'))

function setForm(next: FormValue): void {
  occupy.setDraft({ editingId: editingId.value, form: next })
}

function confirm(): void {
  const segments = form.value.segments.map((seg) => {
    const feature = map.feature(seg.featureId)
    return {
      ...seg,
      rangeMode: 'ALL' as const,
      startM: 0,
      endM: feature ? roadLengthM(feature) : seg.endM,
    }
  })
  occupy.setDraft({ editingId: editingId.value, form: { ...form.value, segments } })
  router.push(back.value)
}
</script>

<template>
  <AppShell title="选择占道位置" :back="back" flush bare>
    <div class="pick-page">
      <SegmentPicker
        :value="form"
        :conflicts="[]"
        pick-only
        show-zoom
        @update:value="setForm"
      />
    </div>

    <template #action>
      <button type="button" class="btn primary" @click="confirm">确定</button>
    </template>
  </AppShell>
</template>
