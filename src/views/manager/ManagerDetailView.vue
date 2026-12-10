<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { REJECT_PRESETS } from '@/types'
import type { AppStatus } from '@/types'
import { useMapStore } from '@/stores/map'
import { useMetaStore } from '@/stores/meta'
import { useOccupyStore } from '@/stores/occupy'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import { approvalVerdict } from '@/utils/approval'
import { occupyText, segmentText, vehiclesText } from '@/utils/format'
import { roadColorsFor } from '@/utils/occupyView'
import { applyPeriodText, formatIsoCn, occupySpanText } from '@/utils/time'
import AppShell from '@/components/shell/AppShell.vue'
import SiteMapView from '@/components/map/SiteMapView.vue'
import BottomSheet from '@/components/ui/BottomSheet.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import StateView from '@/components/ui/StateView.vue'

const route = useRoute()
const router = useRouter()
const map = useMapStore()
const occupy = useOccupyStore()
const ui = useUiStore()
const auth = useAuthStore()

const id = computed(() => String(route.params.id || ''))
const meta = useMetaStore()
const app = computed(() => occupy.find(id.value))
const showConflict = ref(true)
const rejecting = ref(false)
const opinion = ref('')
const loading = ref(true)
const loadError = ref('')
const busy = ref(false)
const preset = computed(() => meta.data.rejectPresets ?? REJECT_PRESETS)

const hits = computed(() => app.value?.conflicts ?? [])
const conflictIds = computed(() => [...new Set(hits.value.map((hit) => hit.featureId))])
const myStage = computed<AppStatus>(() => (auth.isAreaManager ? 'PENDING' : 'SITE_PENDING'))
const canAct = computed(() => app.value?.actions?.canApprove ?? app.value?.status === myStage.value)
const canEdit = computed(
  () =>
    app.value?.actions?.canEdit ??
    (app.value?.status === 'PENDING' ||
      app.value?.status === 'SITE_PENDING' ||
      app.value?.status === 'APPROVED'),
)

async function load(): Promise<void> {
  loading.value = true
  loadError.value = ''
  const loaded = await occupy.loadDetail(id.value)
  loading.value = false
  if (!loaded) loadError.value = occupy.error || '没有这张单据'
}

onMounted(() => {
  void load()
})

// 路段色块与导出 PDF 同色：按 segments 顺序取 ROAD_PALETTE，一条路段一种颜色
const roadColors = computed(() => roadColorsFor(app.value?.segments ?? []))
const slices = computed(() =>
  (app.value?.segments ?? []).map((seg) => ({
    featureId: seg.featureId,
    startM: seg.startM,
    endM: seg.endM,
    color: roadColors.value[seg.featureId] || '#0F3D91',
  })),
)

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
  <AppShell v-if="!app" title="审批详情" back="/manager">
    <StateView
      :loading="loading"
      :error="loadError"
      :empty="!loading && !loadError ? '没有这张单据' : ''"
      @retry="load"
    />
  </AppShell>

  <AppShell v-else title="审批详情" back="/manager">
    <div class="between">
      <b class="code">{{ app.code }}</b>
      <span>
        <button
          v-if="canEdit"
          type="button"
          class="text-btn"
          @click="router.push(`/manager/edit/${app.id}`)"
        >
          编辑本单
        </button>
        <StatusPill :status="app.status" />
      </span>
    </div>
    <span v-if="app.source === 'MANAGER'" class="tag">管理员录入</span>

    <div v-if="hits.length" class="banner purple">
      <b>本单与以下 {{ hits.length }} 项申请在同一道路同一时段重叠</b>
      <button
        v-for="hit in hits"
        :key="`${hit.otherId}-${hit.featureId}`"
        type="button"
        class="linkish"
        @click="router.push(`/manager/app/${hit.otherId}`)"
      >
        {{ hit.otherUnit }} · {{ hit.otherTime }} · {{ hit.otherType }} · {{ hit.otherPurpose }}
      </button>
      <button
        v-if="conflictIds.length"
        type="button"
        class="btn ghost block"
        @click="
          router.push(`/manager/conflict/${conflictIds[0]}?date=${app.date}`)
        "
      >
        查看冲突对比
      </button>
    </div>

    <div class="chips">
      <button
        type="button"
        :class="!showConflict ? 'chip on' : 'chip'"
        @click="showConflict = false"
      >
        只看本单
      </button>
      <button
        type="button"
        :class="showConflict ? 'chip on' : 'chip'"
        @click="showConflict = true"
      >
        叠加冲突单
      </button>
    </div>

    <div class="overview-map">
      <SiteMapView
        :primary-ids="app.segments.map((seg) => seg.featureId)"
        :dashed-ids="conflictIds"
        :show-dashed="showConflict"
        show-legend
        :slices="slices"
      />
    </div>

    <section class="block">
      <h3>申请内容</h3>
      <div class="kv"><span>申请单位</span><b>{{ app.applicantUnit }}</b></div>
      <div class="kv"><span>联系人</span><b>{{ app.contact }} {{ app.phone }}</b></div>
      <div class="kv"><span>作业内容</span><b>{{ app.reason || '未填' }}</b></div>
      <div class="kv"><span>用途</span><b>{{ app.purpose }}</b></div>
      <div class="kv"><span>占道类型</span><b>{{ occupyText(app.defaultOccupy) }}</b></div>
      <div class="kv">
        <span>申请时段</span>
        <b>{{ applyPeriodText({ date: app.date, endDate: app.applyEndDate, startTime: app.startTime }) }}</b>
      </div>
      <div class="kv">
        <span>占道时间</span>
        <b>{{
          occupySpanText({
            date: app.date,
            endDate: app.applyEndDate,
            startTime: app.startTime,
            endTime: app.endTime,
          })
        }}</b>
      </div>
      <div class="kv">
        <span>占道位置</span>
        <b>
          {{
            app.segments
              .map((seg) => `${segmentText(seg, map.features)}（${occupyText(seg.occupyType)}）`)
              .join('；') || '未选路段'
          }}
        </b>
      </div>
      <div class="kv"><span>车辆设备</span><b>{{ vehiclesText(app.vehicles) }}</b></div>
      <div class="kv"><span>安全措施</span><b>{{ app.safety.join('、') || '未填' }}</b></div>
      <div class="kv"><span>备注</span><b>{{ app.remark || '无' }}</b></div>
    </section>

    <section class="block">
      <h3>审批结果</h3>
      <!-- 两级审批各占一个节点：片区经理先，场保部后 -->
      <div class="approval-node">
        <b>片区经理</b>
        <template v-if="app.areaApproval">
          <p>【{{ approvalVerdict(app.areaApproval.action) }}】{{ app.areaApproval.opinion }}</p>
          <span>{{ app.areaApproval.approver }} {{ formatIsoCn(app.areaApproval.time) }}</span>
        </template>
        <p v-else>待审批</p>
      </div>
      <div class="approval-node">
        <b>场保部</b>
        <template v-if="app.approval">
          <p>【{{ approvalVerdict(app.approval.action) }}】{{ app.approval.opinion }}</p>
          <span>{{ app.approval.approver }} {{ formatIsoCn(app.approval.time) }}</span>
          <span v-if="app.approval.adjustNote">调整说明：{{ app.approval.adjustNote }}</span>
        </template>
        <p v-else>{{ app.areaApproval ? '待审批' : '待片区经理审批' }}</p>
      </div>
    </section>

    <template v-if="canAct" #action>
      <div class="action-col">
        <div class="action-row">
          <button type="button" class="btn ghost danger" @click="rejecting = true" :disabled="busy">驳回</button>
          <button type="button" class="btn primary" :disabled="busy" @click="pass">通过</button>
        </div>
        <button
          v-if="auth.isManager"
          type="button"
          class="btn ghost block"
          @click="router.push(`/manager/edit/${app.id}?intent=pass`)"
        >
          修改后通过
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
