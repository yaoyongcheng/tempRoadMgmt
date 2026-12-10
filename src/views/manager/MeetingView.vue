<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { RoadTone } from '@/types'
import type { ConflictGroup } from '@/utils/conflict'
import { useMapStore } from '@/stores/map'
import { useOccupyStore } from '@/stores/occupy'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import { mapConflictGroup } from '@/api/mappers'
import { fetchMeeting, fetchOverview } from '@/api/service'
import type { MeetingVO } from '@/api/vo'
import { formatCnDate, tomorrowISO } from '@/utils/time'
import AppShell from '@/components/shell/AppShell.vue'
import SiteMapView from '@/components/map/SiteMapView.vue'
import BottomSheet from '@/components/ui/BottomSheet.vue'
import StateView from '@/components/ui/StateView.vue'

const router = useRouter()
const map = useMapStore()
const occupy = useOccupyStore()
const ui = useUiStore()

const ask = ref(false)
const tomorrow = tomorrowISO()
const meeting = ref<MeetingVO | null>(null)
const colors = ref<Record<string, RoadTone>>({})
const loading = ref(true)
const loadError = ref('')
const busy = ref(false)

const groups = computed<ConflictGroup[]>(() =>
  (meeting.value?.groups ?? []).map(mapConflictGroup),
)
const pending = computed(() => meeting.value?.pendingCount ?? 0)

async function load(): Promise<void> {
  loading.value = true
  loadError.value = ''
  try {
    const [data, overview] = await Promise.all([
      fetchMeeting(tomorrow),
      fetchOverview({ date: tomorrow, startTime: '00:00', endTime: '24:00' }),
    ])
    meeting.value = data
    colors.value = Object.fromEntries(
      overview.roads.map((road) => [road.featureId, road.tone]),
    ) as Record<string, RoadTone>
  } catch (error) {
    loadError.value = error instanceof ApiError ? error.message : '协调会数据加载失败'
  } finally {
    loading.value = false
  }
}

onMounted(load)

async function finish(force = false): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const result = await occupy.confirmMeeting(tomorrow, force)
    ask.value = false
    ui.toast(result.message || '次日占道总图已生成')
    router.push('/map')
  } catch (error) {
    if (error instanceof ApiError && error.code === 'CONFLICT_EXISTS') {
      ask.value = true
      await load()
      return
    }
    ui.toast(error instanceof ApiError ? error.message : '确认失败')
  } finally {
    busy.value = false
  }
}

async function keepFirst(ids: string[]): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await occupy.resolveKeepFirst(ids)
    ui.toast('已通过原单，并驳回冲突申请')
    await load()
  } catch (error) {
    ui.toast(error instanceof ApiError ? error.message : '处理失败')
  } finally {
    busy.value = false
  }
}

/** 冲突组里排在后面的那一单，调整时段 / 路段都从它下手 */
function laterId(group: { apps: { id: string }[] }): string {
  return group.apps[group.apps.length - 1]?.id ?? ''
}

function onConfirm(): void {
  if (groups.value.length) {
    ask.value = true
    return
  }
  void finish(false)
}
</script>

<template>
  <AppShell title="次日协调会" back="/manager">
    <div class="banner">明日 {{ formatCnDate(tomorrow) }} 16:00–17:00 协调会</div>
    <p class="hint">
      待审批 {{ pending }} 张 · 冲突 {{ groups.length }} 处。快捷处理只串联结论，不记纪要、不签到。
    </p>

    <div class="overview-map">
      <SiteMapView :color-map="colors" show-legend />
    </div>

    <StateView
      :loading="loading"
      :error="loadError"
      :empty="!groups.length ? '次日暂无冲突路段' : ''"
      empty-sub="可直接确认，生成次日占道总图"
      @retry="load"
    />

    <article v-for="group in loading || loadError ? [] : groups" :key="group.key" class="app-card static">
      <div class="between">
        <b>{{ map.feature(group.featureId)?.name || group.featureId }}</b>
        <span :class="group.severity === 'SEVERE' ? 'flag severe' : 'flag'">
          {{ group.severity === 'SEVERE' ? '严重' : '一般' }}
        </span>
      </div>
      <p>{{ group.apps.length }} 张 · {{ group.overlapText }}</p>
      <p>
        {{
          group.apps
            .map((app) => `${app.unitShort} ${app.startTime}–${app.endTime} ${app.purpose}`)
            .join('；')
        }}
      </p>
      <button
        type="button"
        class="text-btn linkish"
        @click="router.push(`/manager/conflict/${group.featureId}?date=${group.date}`)"
      >
        查看冲突对比
      </button>
      <div class="stack">
        <button
          type="button"
          class="btn primary block"
          @click="keepFirst(group.apps.map((app) => app.id))" :disabled="busy"
        >
          通过原单并驳回后者
        </button>
        <button
          type="button"
          class="btn ghost block"
          @click="router.push(`/manager/edit/${laterId(group)}?focus=time`)"
        >
          调整后者时段
        </button>
        <button
          type="button"
          class="btn ghost block"
          @click="router.push(`/manager/edit/${laterId(group)}?focus=map`)"
        >
          调整后者路段
        </button>
      </div>
    </article>

    <template #action>
      <button type="button" class="btn primary block" :disabled="busy" @click="onConfirm">
        全部确认，生成次日占道总图
      </button>
    </template>

    <BottomSheet :open="ask" title="仍有冲突" @close="ask = false">
      <p>还有 {{ groups.length }} 处冲突。确认后，剩余待审批将全部置为已审批，并生成次日总图。</p>
      <button type="button" class="btn primary block" @click="finish(true)">确认生成</button>
    </BottomSheet>
  </AppShell>
</template>
