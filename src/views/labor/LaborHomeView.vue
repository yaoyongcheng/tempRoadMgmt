<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { AppStatus } from '@/types'
import { useMapStore } from '@/stores/map'
import { useOccupyStore } from '@/stores/occupy'
import { useUiStore } from '@/stores/ui'
import { formatCnDate, isPastDeadline, todayISO, tomorrowISO } from '@/utils/time'
import { roadNames } from '@/utils/format'
import AppShell from '@/components/shell/AppShell.vue'
import ApplyFields from '@/components/ui/ApplyFields.vue'
import BottomSheet from '@/components/ui/BottomSheet.vue'
import StateView from '@/components/ui/StateView.vue'
import AppIcon from '@/components/ui/AppIcon.vue'

type TabId = 'ALL' | AppStatus
type OccupyFilter = 'ALL' | 'FULL' | 'HALF'
type DateFilter = 'ALL' | 'TODAY' | 'TOMORROW'

const TABS: { id: TabId; label: string }[] = [
  { id: 'ALL', label: '全部' },
  { id: 'DRAFT', label: '待提交' },
  { id: 'PENDING', label: '审批中' },
]

const OCCUPY_FILTERS: { id: OccupyFilter; label: string }[] = [
  { id: 'ALL', label: '不限' },
  { id: 'FULL', label: '全占' },
  { id: 'HALF', label: '半占' },
]

const DATE_FILTERS: { id: DateFilter; label: string }[] = [
  { id: 'ALL', label: '不限' },
  { id: 'TODAY', label: '今日' },
  { id: 'TOMORROW', label: '明日' },
]

const map = useMapStore()
const occupy = useOccupyStore()
const ui = useUiStore()
const router = useRouter()

const tab = ref<TabId>('ALL')
const keyword = ref('')
const occupyFilter = ref<OccupyFilter>('ALL')
const dateFilter = ref<DateFilter>('ALL')
const filterOpen = ref(false)
const now = ref(new Date())
const timer = window.setInterval(() => {
  now.value = new Date()
}, 30_000)
onBeforeUnmount(() => window.clearInterval(timer))

const closed = computed(() => isPastDeadline(now.value))
const filtering = computed(() => occupyFilter.value !== 'ALL' || dateFilter.value !== 'ALL')

const mine = computed(() =>
  [...occupy.apps].sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt)),
)

onMounted(() => {
  if (!occupy.loaded) void occupy.loadList()
})

function reload(): void {
  void occupy.loadList()
}

const shown = computed(() => {
  const text = keyword.value.trim().toLowerCase()
  return mine.value.filter((app) => {
    if (tab.value !== 'ALL' && app.status !== tab.value) return false
    if (occupyFilter.value !== 'ALL') {
      const types = app.segments.length
        ? app.segments.map((seg) => seg.occupyType)
        : [app.defaultOccupy]
      if (!types.includes(occupyFilter.value)) return false
    }
    if (dateFilter.value === 'TODAY' && app.date !== todayISO(now.value)) return false
    if (dateFilter.value === 'TOMORROW' && app.date !== tomorrowISO(now.value)) return false
    if (!text) return true
    const blob = [
      app.code,
      app.reason,
      app.purpose,
      app.contact,
      app.phone,
      formatCnDate(app.date),
      app.roadNamesText || roadNames(app.segments, map.features),
    ]
      .join(' ')
      .toLowerCase()
    return blob.includes(text)
  })
})

function openNew(): void {
  if (closed.value) {
    ui.toast('今日申请已截止，请线下与场保部沟通')
    return
  }
  router.push('/labor/new')
}

function resetFilter(): void {
  occupyFilter.value = 'ALL'
  dateFilter.value = 'ALL'
}
</script>

<template>
  <AppShell title="占道申请" tab="home">
    <div class="home-list">
      <label class="list-search">
        <AppIcon name="search" :size="18" />
        <input v-model="keyword" placeholder="请输入关键字" enterkeyhint="search" />
      </label>

      <div class="tab-filter-row">
        <div class="status-pills">
          <button
            v-for="item in TABS"
            :key="item.id"
            type="button"
            :class="{ on: tab === item.id }"
            @click="tab = item.id"
          >
            {{ item.label }}
          </button>
        </div>
        <button
          type="button"
          :class="filtering ? 'filter-btn on' : 'filter-btn'"
          @click="filterOpen = true"
        >
          筛选
          <AppIcon name="down" :size="14" />
        </button>
      </div>

      <StateView
        :loading="occupy.loading && !occupy.loaded"
        :error="occupy.error"
        :empty="
          shown.length === 0
            ? keyword.trim() || filtering
              ? '没有符合条件的申请'
              : '这个状态下还没有申请'
            : ''
        "
        :empty-sub="
          tab === 'ALL' && !keyword.trim() && !filtering
            ? '点右下角「新建占道申请」开始填写'
            : ''
        "
        @retry="reload"
      />

      <button
        v-for="app in occupy.error ? [] : shown"
        :key="app.id"
        type="button"
        class="apply-card"
        @click="router.push(`/labor/app/${app.id}`)"
      >
        <ApplyFields :app="app" :features="map.features" />
      </button>
    </div>

    <BottomSheet :open="filterOpen" title="筛选" @close="filterOpen = false">
      <p class="filter-label">占道类型</p>
      <div class="status-pills">
        <button
          v-for="item in OCCUPY_FILTERS"
          :key="item.id"
          type="button"
          :class="{ on: occupyFilter === item.id }"
          @click="occupyFilter = item.id"
        >
          {{ item.label }}
        </button>
      </div>

      <p class="filter-label">申请日期</p>
      <div class="status-pills">
        <button
          v-for="item in DATE_FILTERS"
          :key="item.id"
          type="button"
          :class="{ on: dateFilter === item.id }"
          @click="dateFilter = item.id"
        >
          {{ item.label }}
        </button>
      </div>

      <button type="button" class="btn ghost block" @click="resetFilter">重置</button>
    </BottomSheet>

    <Teleport to="#app-frame">
      <button
        type="button"
        :class="closed ? 'fab-apply is-disabled' : 'fab-apply'"
        @click="openNew"
      >
        + 新建占道申请
      </button>
    </Teleport>
  </AppShell>
</template>
