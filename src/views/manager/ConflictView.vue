<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { ConflictGroup } from '@/utils/conflict'
import { useMapStore } from '@/stores/map'
import { useOccupyStore } from '@/stores/occupy'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import { mapConflictGroup } from '@/api/mappers'
import { fetchConflictGroup } from '@/api/service'
import { resolveRoadColor } from '@/utils/mapLegends'
import { formatCnDate } from '@/utils/time'
import { unitAlias } from '@/utils/format'
import AppShell from '@/components/shell/AppShell.vue'
import SiteMapView from '@/components/map/SiteMapView.vue'
import ApplyFields from '@/components/ui/ApplyFields.vue'
import StateView from '@/components/ui/StateView.vue'

const route = useRoute()
const router = useRouter()
const map = useMapStore()
const occupy = useOccupyStore()
const ui = useUiStore()

const featureId = computed(() => String(route.params.featureId || ''))
const date = computed(() => (route.query.date ? String(route.query.date) : undefined))
const feature = computed(() => map.feature(featureId.value))
const group = ref<ConflictGroup | null>(null)
const loading = ref(true)
const loadError = ref('')
const busy = ref(false)

/** 冲突组来自接口；组内单据补一次详情，地图上才能按里程画虚线 */
const apps = computed(() => (group.value?.apps ?? []).map((app) => occupy.find(app.id) ?? app))
const later = computed(() => apps.value[apps.value.length - 1])

const slices = computed(() => {
  const total =
    feature.value && feature.value.geometry.kind === 'polyline'
      ? feature.value.geometry.lengthM
      : 0
  if (!apps.value.length || !(total > 0)) return []
  // 与审批详情 / 选段页一致：冲突路段整条高亮（虚线区分冲突），不按 CUSTOM 子区间截断
  return [
    {
      featureId: featureId.value,
      startM: 0,
      endM: total,
      color: resolveRoadColor('conflict'),
      dash: '6 4',
    },
  ]
})

async function load(): Promise<void> {
  loading.value = true
  loadError.value = ''
  try {
    group.value = mapConflictGroup(await fetchConflictGroup(featureId.value, date.value))
    await Promise.all(group.value.apps.map((app) => occupy.loadDetail(app.id)))
  } catch (error) {
    group.value = null
    // 组已处理完时后端返回 404，按空态展示而不是错误
    if (!(error instanceof ApiError && error.status === 404)) {
      loadError.value = error instanceof ApiError ? error.message : '冲突组加载失败'
    }
  } finally {
    loading.value = false
  }
}

onMounted(load)

async function resolve(): Promise<void> {
  if (!group.value || busy.value) return
  busy.value = true
  try {
    await occupy.resolveKeepFirst(group.value.apps.map((app) => app.id))
    ui.toast('已通过原单，并驳回冲突申请')
    router.push('/manager')
  } catch (error) {
    ui.toast(error instanceof ApiError ? error.message : '处理失败')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <AppShell v-if="!group || !feature" title="冲突对比" back="/manager">
    <StateView
      :loading="loading"
      :error="loadError"
      :empty="!loading && !loadError ? '这组冲突已经处理完' : ''"
      @retry="load"
    />
  </AppShell>

  <AppShell v-else title="冲突对比" back="/manager">
    <div class="between">
      <b>{{ feature.name }}</b>
      <span :class="group.severity === 'SEVERE' ? 'flag severe' : 'flag'">
        {{ group.severity === 'SEVERE' ? '严重' : '一般' }}
      </span>
    </div>
    <p class="hint">
      {{ formatCnDate(group.date) }} · {{ group.overlapText }} ·
      {{ apps.map((app) => unitAlias(app)).join('、') }}
    </p>

    <div class="overview-map">
      <SiteMapView show-legend :conflict-ids="[featureId]" :slices="slices" />
    </div>

    <button
      v-for="(app, index) in apps"
      :key="app.id"
      type="button"
      class="apply-card"
      @click="router.push(`/manager/app/${app.id}`)"
    >
      <p class="hint">{{ index === 0 ? '原单' : '后者' }}</p>
      <ApplyFields :app="app" :features="map.features" />
    </button>

    <div class="stack">
      <button type="button" class="btn primary block" @click="resolve" :disabled="busy">通过原单并驳回后者</button>
      <button
        v-if="later"
        type="button"
        class="btn ghost block"
        @click="router.push(`/manager/edit/${later.id}?focus=time`)"
      >
        调整后者时段
      </button>
      <button
        v-if="later"
        type="button"
        class="btn ghost block"
        @click="router.push(`/manager/edit/${later.id}?pick=1`)"
      >
        调整后者路段
      </button>
    </div>
  </AppShell>
</template>
