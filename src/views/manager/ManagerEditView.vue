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
import AppShell from '@/components/shell/AppShell.vue'
import OccupyForm from '@/components/form/OccupyForm.vue'
import BottomSheet from '@/components/ui/BottomSheet.vue'
import StateView from '@/components/ui/StateView.vue'

const route = useRoute()
const router = useRouter()
const map = useMapStore()
const occupy = useOccupyStore()
const ui = useUiStore()

const id = computed(() => String(route.params.id || ''))
const app = computed(() => occupy.find(id.value))
const focus = computed(() => String(route.query.focus || ''))
/** 从总图 → 详情 → 编辑进来的链路：返回与保存都要把 from=map 带回详情，详情才能回到总图 */
const fromMap = computed(() => route.query.from === 'map')
/** 返回详情的路径：来源是总图时带回 from=map，详情页才知道该回总图 */
const detailBack = computed(() => (fromMap.value ? `/manager/app/${id.value}?from=map` : `/manager/app/${id.value}`))
/** 本页自身（含 from=map）：选段子页「确定 / 返回」都要回到这里，而不是直接跳详情 */
const editPath = computed(() => (fromMap.value ? `/manager/edit/${id.value}?from=map` : `/manager/edit/${id.value}`))

const form = ref<FormValue | null>(null)

const ask = ref(false)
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
  // 从选段页返回：它把改动写在 pickDraft 里，这里取回来接着用（取完即清，
  // 免得下次再进来自动套上一份过期草稿）；没有草稿才用服务端数据重建表单
  const pick = occupy.pickDraft
  const resumed = pick && pick.appId === id.value ? pick.form : null
  form.value = resumed ?? formFromApp(loaded)
  if (resumed) occupy.setPickDraft(null)
  // 冲突提示需要同一天其它单据的路段与时段，摘要里没有，先补详情
  await occupy.ensureDayDetails(loaded.date)
  loading.value = false
  // 冲突页「调整后者路段」：加载完详情直接进选段页，用户看到的就是地图
  if (route.query.pick === '1') {
    openPick(true)
    return
  }
  if (!focus.value) return
  await nextTick()
  document.getElementById('edit-form')?.scrollIntoView({ block: 'start' })
})

/**
 * 打开「选择占道位置」子页。
 *
 * 编辑页不再就地嵌地图（用户要求去掉底部那块），点「占道位置」整页跳过去，
 * 与劳务端新建页同一个页面、同一套手势；表单里还没保存的原因 / 措施等一并
 * 放进 pickDraft 带过去，返回时再取回，不会丢。
 */
function openPick(replace = false): void {
  const value = form.value
  if (!value) return
  occupy.setPickDraft({ appId: id.value, back: editPath.value, form: value })
  const target = { path: `/manager/edit/${id.value}/pick` }
  if (replace) void router.replace(target)
  else void router.push(target)
}

async function save(force = false): Promise<void> {
  const item = app.value
  const value = form.value
  if (!item || !value || busy.value) return
  const issue = step1Issue(value) || step2Issue(value, map.features) || vehicleBindingIssue(value)
  if (issue) {
    ui.toast(issue.message)
    focusField(issue.field)
    return
  }
  if (!force && conflicts.value.length) {
    ask.value = true
    return
  }
  busy.value = true
  try {
    await occupy.saveManagerEdit(item.id, value)
    ui.toast('修改已保存')
    router.replace({ path: `/manager/app/${item.id}`, query: fromMap.value ? { from: 'map' } : {} })
  } catch (error) {
    ui.toast(error instanceof ApiError ? error.message : '保存失败')
  } finally {
    busy.value = false
  }
}

function confirmSave(): void {
  ask.value = false
  void save(true)
}
</script>

<template>
  <AppShell v-if="!app || !form" title="编辑本单" :back="detailBack" back-fixed>
    <StateView
      :loading="loading"
      :error="loadError"
      :empty="!loading && !loadError ? '没有这张单据' : ''"
      @retry="() => router.go(0)"
    />
  </AppShell>

  <AppShell v-else title="编辑本单" :back="detailBack" back-fixed>
    <!-- 与「新建占道申请」同一套 8 行表单：单位/联系人/电话与申请时段只读（与审批详情一致），
         占道时间随车辆汇总，占道位置点开整页跳选段子页 -->
    <div id="edit-form">
      <OccupyForm
        :value="form"
        with-map
        lock-date
        @update:value="form = $event"
        @pick="openPick()"
      />
    </div>

    <template #action>
      <button type="button" class="btn primary" :disabled="busy" @click="save()">
        {{ busy ? '保存中…' : '保存修改' }}
      </button>
    </template>

    <BottomSheet :open="ask" title="仍有冲突" @close="ask = false">
      <p>修改后仍与 {{ conflicts.length }} 项申请重叠。冲突不禁止保存，请确认已与相关单位沟通。</p>
      <p v-for="hit in conflicts" :key="`${hit.otherId}-${hit.featureId}`" class="hint">
        {{ hit.otherUnit }} {{ hit.otherTime }} {{ hit.otherPurpose }} · 重叠 {{ hit.overlapMin }} 分钟
      </p>
      <button type="button" class="btn primary block" :disabled="busy" @click="confirmSave">仍然保存</button>
    </BottomSheet>
  </AppShell>
</template>
