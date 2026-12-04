<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useComplaintStore } from '@/stores/complaint'
import { useMapStore } from '@/stores/map'
import { useOccupyStore } from '@/stores/occupy'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import { occupyText, segmentText, statusSentence, vehiclesText } from '@/utils/format'
import { formatCnDate, formatIsoCn } from '@/utils/time'
import AppShell from '@/components/shell/AppShell.vue'
import SiteMapView from '@/components/map/SiteMapView.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import ComplaintPill from '@/components/ui/ComplaintPill.vue'
import StateView from '@/components/ui/StateView.vue'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const map = useMapStore()
const occupy = useOccupyStore()
const complaints = useComplaintStore()
const ui = useUiStore()

const id = computed(() => String(route.params.id || ''))
const app = computed(() => occupy.find(id.value))
const loading = ref(true)
const loadError = ref('')
const busy = ref(false)
const mine = computed(() => app.value?.ownerId === auth.profile.id)
const relatedComplaints = computed(() =>
  complaints.complaints.filter((item) => item.appId === id.value),
)

const action = computed<'withdraw' | 'edit' | 'continue' | 'complaint' | null>(() => {
  const item = app.value
  if (!item || !mine.value) return null
  if (item.status === 'PENDING') return 'withdraw'
  if (item.status === 'REJECTED') return 'edit'
  if (item.status === 'DRAFT') return 'continue'
  return 'complaint'
})

async function load(): Promise<void> {
  loading.value = true
  loadError.value = ''
  const loaded = await occupy.loadDetail(id.value)
  loading.value = false
  if (!loaded) loadError.value = occupy.error || '没有这张单据'
}

onMounted(() => {
  void load()
  if (!complaints.loaded) void complaints.loadList()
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

function actionText(value: string): string {
  if (value === 'APPROVE') return '通过'
  if (value === 'REJECT') return '驳回'
  if (value === 'APPROVE_AFTER_EDIT') return '修改后通过'
  return '取消占道'
}
</script>

<template>
  <AppShell v-if="!app" title="申请详情" back="/labor">
    <StateView
      :loading="loading"
      :error="loadError"
      :empty="!loading && !loadError ? '没有这张单据' : ''"
      @retry="load"
    />
  </AppShell>

  <AppShell v-else title="申请详情" back="/labor">
      <div class="between">
        <b class="code">{{ app.code }}</b>
        <StatusPill :status="app.status" />
      </div>
      <span v-if="app.source === 'MANAGER'" class="tag">管理员录入</span>
      <p class="sentence">{{ statusSentence(app.status, app.approval?.adjustNote) }}</p>

      <div class="detail-map">
        <SiteMapView :selected-ids="app.segments.map((seg) => seg.featureId)" show-zoom />
      </div>

      <div v-if="app.approval?.adjustNote" class="banner">
        调整说明：{{ app.approval.adjustNote }}
      </div>

      <section class="block">
        <h3>申请内容</h3>
        <div class="kv"><span>申请单位</span><b>{{ app.applicantUnit }}</b></div>
        <div class="kv"><span>占道类型</span><b>{{ occupyText(app.defaultOccupy) }}</b></div>
        <div class="kv"><span>联系人</span><b>{{ app.contact }} {{ app.phone }}</b></div>
        <div class="kv">
          <span>申请时间</span>
          <b>{{ formatCnDate(app.date) }} {{ app.startTime }}–{{ app.endTime }}</b>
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
        <template v-if="app.approval">
          <div class="kv">
            <span>审批人</span><b>{{ app.approval.dept }} {{ app.approval.approver }}</b>
          </div>
          <div class="kv"><span>审批时间</span><b>{{ formatIsoCn(app.approval.time) }}</b></div>
          <div class="kv"><span>动作</span><b>{{ actionText(app.approval.action) }}</b></div>
          <div class="kv"><span>意见</span><b>{{ app.approval.opinion }}</b></div>
        </template>
        <p v-else class="hint">尚未审批</p>
      </section>

      <section v-if="mine && relatedComplaints.length" class="block">
        <h3>现场投诉</h3>
        <div v-for="item in relatedComplaints" :key="item.id" class="timeline">
          <b>
            {{ formatIsoCn(item.createdAt) }}
            <ComplaintPill :status="item.status" />
          </b>
          <p>{{ item.reason }}</p>
          <div v-if="item.photos.length" class="photo-grid">
            <a v-for="(src, index) in item.photos" :key="`${item.id}-${index}`" :href="src" target="_blank" rel="noreferrer">
              <img :src="src" alt="现场照片" />
            </a>
          </div>
          <div v-if="item.status === 'REPLIED' && item.reply" class="reply-box">
            <b>管理员回复</b>
            <p>{{ item.reply.opinion }}</p>
            <p class="hint">{{ item.reply.dept }} {{ item.reply.operator }} · {{ formatIsoCn(item.reply.time) }}</p>
          </div>
          <p v-else class="hint">等待管理员回复</p>
        </div>
      </section>

      <section class="block">
        <h3>处理记录</h3>
        <div v-for="(item, index) in app.history" :key="`${item.time}-${index}`" class="timeline">
          <b>{{ item.action }} · {{ item.operator }}</b>
          <span>{{ formatIsoCn(item.time) }}</span>
          <p v-for="change in item.changes || []" :key="change.field">
            {{ change.field }}：{{ change.from }} → {{ change.to }}
          </p>
        </div>
        <p v-if="!app.history.length" class="hint">暂无记录</p>
      </section>
    <template #action>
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
      <template v-else-if="action === 'complaint'">
        <button type="button" class="btn primary" @click="router.push(`/labor/complaint/${app.id}`)">
          现场投诉
        </button>
      </template>
    </template>
  </AppShell>
</template>
