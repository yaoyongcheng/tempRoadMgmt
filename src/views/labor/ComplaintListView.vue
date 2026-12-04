<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { ComplaintStatus } from '@/types'
import { useComplaintStore } from '@/stores/complaint'
import { useMapStore } from '@/stores/map'
import { useOccupyStore } from '@/stores/occupy'
import { useUiStore } from '@/stores/ui'
import { formatIsoCn } from '@/utils/time'
import AppShell from '@/components/shell/AppShell.vue'
import ApplyFields from '@/components/ui/ApplyFields.vue'
import BottomSheet from '@/components/ui/BottomSheet.vue'
import ComplaintPill from '@/components/ui/ComplaintPill.vue'
import StateView from '@/components/ui/StateView.vue'

type Filter = 'ALL' | ComplaintStatus

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'ALL', label: '全部' },
  { id: 'SUBMITTED', label: '已提交' },
  { id: 'REPLIED', label: '已回复' },
]

const map = useMapStore()
const occupy = useOccupyStore()
const complaints = useComplaintStore()
const ui = useUiStore()
const router = useRouter()

const filter = ref<Filter>('ALL')
const pick = ref(false)

const recent = computed(() =>
  occupy.apps
    .filter((app) => app.status !== 'DRAFT')
    .sort((a, b) => (b.submittedAt || b.createdAt).localeCompare(a.submittedAt || a.createdAt))
    .slice(0, 10),
)
const mine = computed(() => complaints.complaints)
const shown = computed(() =>
  mine.value.filter((item) => filter.value === 'ALL' || item.status === filter.value),
)

onMounted(() => {
  void complaints.loadList()
  if (!occupy.loaded) void occupy.loadList()
})

function reload(): void {
  void complaints.loadList()
  void occupy.loadList()
}

function startNew(): void {
  if (!recent.value.length) {
    ui.toast('还没有已提交的占道申请')
    return
  }
  pick.value = true
}

function choose(appId: string): void {
  pick.value = false
  router.push(`/labor/complaint/${appId}?from=list`)
}
</script>

<template>
  <AppShell title="现场投诉" tab="complaint">
    <div class="home-list">
      <div class="status-pills">
        <button
          v-for="item in FILTERS"
          :key="item.id"
          type="button"
          :class="{ on: filter === item.id }"
          @click="filter = item.id"
        >
          {{ item.label }}
        </button>
      </div>

      <StateView
        :loading="complaints.loading && !complaints.loaded"
        :error="complaints.error"
        :empty="
          shown.length === 0
            ? mine.length === 0
              ? '还没有提交投诉'
              : '这个状态下还没有投诉'
            : ''
        "
        :empty-sub="mine.length === 0 ? '选择一条已提交的占道申请即可发起投诉' : ''"
        @retry="reload"
      />

      <button
        v-for="item in complaints.error ? [] : shown"
        :key="item.id"
        type="button"
        class="apply-card"
        @click="router.push(`/labor/complaint-record/${item.id}`)"
      >
        <div class="apply-card-hd">
          <b class="apply-code">{{ item.appCode }}</b>
          <ComplaintPill :status="item.status" />
        </div>
        <p class="apply-row">
          <span>占道道路：</span>
          <b>{{ item.roadText }}</b>
        </p>
        <p class="apply-row">
          <span>投诉原因：</span>
          <b>{{ item.reason }}</b>
        </p>
        <p class="apply-row">
          <span>提交时间：</span>
          <b>{{ formatIsoCn(item.createdAt) }}</b>
        </p>
        <div v-if="item.status === 'REPLIED' && item.reply" class="reply-box">
          <b>管理员回复</b>
          <p>{{ item.reply.opinion }}</p>
        </div>
      </button>
    </div>

    <BottomSheet :open="pick" title="选择最近的占道申请" @close="pick = false">
      <button
        v-for="app in recent"
        :key="app.id"
        type="button"
        class="apply-card"
        @click="choose(app.id)"
      >
        <ApplyFields :app="app" :features="map.features" />
      </button>
      <p v-if="!recent.length" class="hint">没有可投诉的申请</p>
    </BottomSheet>

    <Teleport to="#app-frame">
      <button type="button" class="fab-apply" @click="startNew">+ 新建投诉</button>
    </Teleport>
  </AppShell>
</template>
