<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useMapStore } from '@/stores/map'
import { useOccupyStore } from '@/stores/occupy'
import { useAuthStore } from '@/stores/auth'
import type { AppStatus } from '@/types'
import { todayISO, tomorrowISO, yesterdayISO } from '@/utils/time'
import AppShell from '@/components/shell/AppShell.vue'
import ApplyFields from '@/components/ui/ApplyFields.vue'
import StateView from '@/components/ui/StateView.vue'

type Tab = 'all' | 'pending' | 'rejected' | 'approved'
type Day = 'all' | 'yesterday' | 'today' | 'tomorrow'

const TABS: { id: Tab; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'pending', label: '待审批' },
  { id: 'rejected', label: '已驳回' },
  { id: 'approved', label: '已审批' },
]

const DAYS: { id: Day; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'yesterday', label: '昨日' },
  { id: 'today', label: '今日' },
  { id: 'tomorrow', label: '明日' },
]

const map = useMapStore()
const occupy = useOccupyStore()
const router = useRouter()

const tab = ref<Tab>('all')
const day = ref<Day>('all')
const now = new Date()

const auth = useAuthStore()
/** 当前账号要处理的那一级：片区经理看 PENDING，场保部看 SITE_PENDING */
const myPending = computed<AppStatus>(() => (auth.isAreaManager ? 'PENDING' : 'SITE_PENDING'))

const pending = computed(
  () => occupy.workbench?.pendingCount ?? occupy.apps.filter((app) => app.status === myPending.value).length,
)
const conflictCount = computed(
  () =>
    occupy.workbench?.conflictCount ??
    occupy.apps.filter((app) => app.status === myPending.value && app.conflict).length,
)

onMounted(() => {
  void occupy.loadList()
  void occupy.loadWorkbench()
})

function reload(): void {
  void occupy.loadList()
  void occupy.loadWorkbench()
}

function dateOf(key: Day): string {
  if (key === 'today') return todayISO(now)
  if (key === 'tomorrow') return tomorrowISO(now)
  if (key === 'yesterday') return yesterdayISO(now)
  return ''
}

const listed = computed(() =>
  occupy.apps
    .filter((app) => app.status !== 'DRAFT')
    .filter((app) => {
      if (tab.value === 'pending') return app.status === myPending.value
      if (tab.value === 'rejected') return app.status === 'REJECTED'
      if (tab.value === 'approved') return app.status === 'APPROVED' || app.status === 'EXPIRED'
      return true
    })
    .filter(
      (app) => tab.value !== 'approved' || day.value === 'all' || app.date === dateOf(day.value),
    )
    .sort((a, b) => {
      if (tab.value === 'pending') {
        return Number(b.conflict) - Number(a.conflict) || a.startTime.localeCompare(b.startTime)
      }
      const timeOf = (app: (typeof occupy.apps)[number]) =>
        app.approval?.time || app.submittedAt || app.updatedAt
      return timeOf(b).localeCompare(timeOf(a))
    }),
)

const emptyText = computed(() => {
  if (tab.value === 'pending') return '没有待审批单据'
  if (tab.value === 'rejected') return '没有已驳回单据'
  if (tab.value === 'approved') return '没有已审批单据'
  return '没有申请'
})
</script>

<template>
  <AppShell title="审批工作台" tab="work">
    <div class="stat-grid flat">
      <div class="stat">
        <b>{{ pending }}</b>
        <span>待审批</span>
      </div>
      <div class="stat" :class="{ alert: conflictCount > 0 }">
        <b>{{ conflictCount }}</b>
        <span>冲突申请</span>
      </div>
    </div>

    <button
      v-if="conflictCount > 0 && auth.isManager"
      type="button"
      class="banner purple link-banner"
      @click="router.push('/manager/meeting')"
    >
      有 {{ conflictCount }} 张申请存在路段时段重叠，进入次日协调会统一处理
    </button>

    <div class="chips tabs">
      <button
        v-for="item in TABS"
        :key="item.id"
        type="button"
        :class="tab === item.id ? 'chip on' : 'chip'"
        @click="tab = item.id"
      >
        {{ item.label }}
      </button>
    </div>

    <div v-if="tab === 'approved'" class="chips">
      <button
        v-for="item in DAYS"
        :key="item.id"
        type="button"
        :class="day === item.id ? 'chip on' : 'chip'"
        @click="day = item.id"
      >
        {{ item.label }}
      </button>
    </div>

    <button
      v-for="app in occupy.error ? [] : listed"
      :key="app.id"
      type="button"
      class="apply-card"
      @click="router.push(`/manager/app/${app.id}`)"
    >
      <ApplyFields
        :app="app"
        :features="map.features"
        :conflict="app.status === myPending && app.conflict"
      />
    </button>

    <StateView
      :loading="occupy.loading && !occupy.loaded"
      :error="occupy.error"
      :empty="listed.length === 0 ? emptyText : ''"
      @retry="reload"
    />

    <template #right>
      <button
        v-if="auth.isManager"
        type="button"
        class="topbar-btn"
        @click="router.push('/manager/meeting')"
      >
        协调会
      </button>
    </template>
  </AppShell>
</template>
