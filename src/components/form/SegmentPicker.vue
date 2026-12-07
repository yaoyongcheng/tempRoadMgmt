<script setup lang="ts">
import { computed, ref } from 'vue'
import type { FormValue, OccupySegment, OccupyType } from '@/types'
import { useMapStore } from '@/stores/map'
import { useMetaStore } from '@/stores/meta'
import { useUiStore } from '@/stores/ui'
import type { ConflictHit } from '@/utils/conflict'
import { chainage, roadLengthM, segmentText } from '@/utils/format'
import { TIME_PRESETS, timeOptions, toMinutes } from '@/utils/time'
import { makeSegment } from '@/utils/form'
import SiteMapView from '../map/SiteMapView.vue'
import DualRange from '../ui/DualRange.vue'
import BottomSheet from '../ui/BottomSheet.vue'

/**
 * 路段选择器
 *
 * - 完整模式（管理员编辑 / 总图补录）：可多段、可调起止里程、可改占道方式；
 * - pickOnly（劳务新建申请）：一次只选一段，点路即选中整段，底部只切全占 / 半占。
 */
const props = withDefaults(
  defineProps<{
    value: FormValue
    conflicts: ConflictHit[]
    mapHeight?: string
    pickOnly?: boolean
    showZoom?: boolean
  }>(),
  { mapHeight: '100%', pickOnly: false, showZoom: false },
)

const emit = defineEmits<{ 'update:value': [value: FormValue] }>()

const map = useMapStore()
const meta = useMetaStore()
const ui = useUiStore()

const activeId = ref<string | null>(null)
const draft = ref<OccupySegment | null>(null)
const openHits = ref(false)

/** 选段页的地图不写死高度，按后端底图 viewBox 的实际宽高比撑开（当前 v6 是 400×286） */
const stageAspect = computed(() => {
  const parts = map.viewBox.trim().split(/[\s,]+/).map(Number)
  const w = Number.isFinite(parts[2]) && parts[2] > 0 ? parts[2] : 400
  const h = Number.isFinite(parts[3]) && parts[3] > 0 ? parts[3] : 520
  return `${w} / ${h}`
})

const active = computed(() => (activeId.value ? map.feature(activeId.value) : undefined))
const length = computed(() => (active.value ? roadLengthM(active.value) : 0))
const allowHalf = computed(() => active.value?.props.allowHalf !== false)
const roadHits = computed(() => props.conflicts.filter((hit) => hit.featureId === activeId.value))
const conflictIds = computed(() => [...new Set(props.conflicts.map((hit) => hit.featureId))])

const chosen = computed<OccupySegment[]>(() => {
  if (props.pickOnly) return props.value.segments.slice(0, 1)
  if (draft.value) {
    const exists = props.value.segments.some((seg) => seg.featureId === draft.value?.featureId)
    return exists
      ? props.value.segments.map((seg) =>
          seg.featureId === draft.value?.featureId ? draft.value : seg,
        )
      : [...props.value.segments, draft.value]
  }
  return props.value.segments
})

const slices = computed(() =>
  chosen.value.map((seg) => {
    const feature = map.feature(seg.featureId)
    const full = feature ? roadLengthM(feature) : seg.endM
    return {
      featureId: seg.featureId,
      startM: props.pickOnly ? 0 : seg.startM,
      endM: props.pickOnly ? full : seg.endM,
      color: seg.occupyType === 'HALF' ? '#F0B429' : '#E23B3B',
    }
  }),
)

const badges = computed(() =>
  conflictIds.value.map((id) => ({
    featureId: id,
    text: `冲突 ${props.conflicts.filter((hit) => hit.featureId === id).length} 项`,
  })),
)

function set(patch: Partial<FormValue>): void {
  emit('update:value', { ...props.value, ...patch })
}

function openRoad(id: string): void {
  const feature = map.feature(id)
  if (!feature || feature.type !== 'ROAD') return
  const existing = props.value.segments.find((seg) => seg.featureId === id)
  const occupy: OccupyType =
    props.value.defaultOccupy === 'HALF' && feature.props.allowHalf !== false ? 'HALF' : 'FULL'

  if (props.pickOnly) {
    const saved: OccupySegment = existing
      ? { ...existing, rangeMode: 'ALL', startM: 0, endM: roadLengthM(feature) }
      : { ...makeSegment(feature, occupy), rangeMode: 'ALL', startM: 0, endM: roadLengthM(feature) }
    set({ segments: [saved], defaultOccupy: saved.occupyType })
    activeId.value = null
    draft.value = null
    return
  }

  if (!existing && props.value.segments.length >= 3) {
    ui.toast('一条申请最多 3 段')
    return
  }
  draft.value = existing ? { ...existing } : makeSegment(feature, occupy)
  activeId.value = id
  openHits.value = false
}

function closeSheet(): void {
  activeId.value = null
  draft.value = null
}

function commit(): void {
  if (!draft.value) return
  if (draft.value.endM - draft.value.startM < 10) {
    ui.toast('占道范围至少 10 米')
    return
  }
  const saved = { ...draft.value }
  const next = props.value.segments.some((seg) => seg.featureId === saved.featureId)
    ? props.value.segments.map((seg) => (seg.featureId === saved.featureId ? saved : seg))
    : [...props.value.segments, saved]
  set({ segments: next, defaultOccupy: saved.occupyType })
  closeSheet()
}

function removeSegment(id: string): void {
  set({ segments: props.value.segments.filter((seg) => seg.featureId !== id) })
}

function setRangeMode(mode: 'ALL' | 'CUSTOM'): void {
  if (!draft.value) return
  draft.value =
    mode === 'ALL'
      ? { ...draft.value, rangeMode: 'ALL', startM: 0, endM: length.value }
      : { ...draft.value, rangeMode: 'CUSTOM' }
}

function setOccupy(type: OccupyType): void {
  if (!draft.value) return
  if (type === 'HALF' && !allowHalf.value) return
  draft.value = { ...draft.value, occupyType: type }
}

function onRange(startM: number, endM: number): void {
  if (!draft.value) return
  draft.value = { ...draft.value, startM, endM, rangeMode: 'CUSTOM' }
}
</script>

<template>
  <div class="picker">
    <div
      class="map-stage"
      data-field="segment"
      :style="
        mapHeight === '100%'
          ? { aspectRatio: stageAspect }
          : { height: mapHeight }
      "
    >
      <SiteMapView
        :selected-ids="chosen.map((seg) => seg.featureId)"
        :conflict-ids="conflictIds"
        :slices="slices"
        :badges="badges"
        :show-zoom="showZoom"
        @road-click="openRoad"
      />
    </div>

    <div v-if="pickOnly && chosen[0]" class="pick-bar">
      <template v-if="chosen[0]">
        <b>{{ map.feature(chosen[0].featureId)?.name }}</b>
        <button
          type="button"
          :class="chosen[0].occupyType === 'FULL' ? 'on' : ''"
          @click="
            set({
              defaultOccupy: 'FULL',
              segments: [{ ...chosen[0], occupyType: 'FULL', rangeMode: 'ALL', startM: 0, endM: roadLengthM(map.feature(chosen[0].featureId)) }],
            })
          "
        >
          全占
        </button>
        <button
          type="button"
          :class="chosen[0].occupyType === 'HALF' ? 'on' : ''"
          :disabled="map.feature(chosen[0].featureId)?.props.allowHalf === false"
          @click="
            set({
              defaultOccupy: 'HALF',
              segments: [{ ...chosen[0], occupyType: 'HALF', rangeMode: 'ALL', startM: 0, endM: roadLengthM(map.feature(chosen[0].featureId)) }],
            })
          "
        >
          半占
        </button>
      </template>
    </div>

    <template v-else>
      <div class="seg-list">
        <div v-for="seg in value.segments" :key="seg.featureId" class="seg-item">
          <div>
            <b>{{ segmentText(seg, map.features) }}</b>
            <span>{{ seg.occupyType === 'HALF' ? '半占' : '全占' }} · {{ value.startTime }}–{{ value.endTime }}</span>
          </div>
          <button type="button" @click="removeSegment(seg.featureId)">删除</button>
        </div>
        <p v-if="!value.segments.length" class="hint">点击地图上的道路，添加占道范围</p>
      </div>

      <BottomSheet :open="Boolean(active && draft)" title="占道范围" @close="closeSheet">
        <template v-if="active && draft">
          <div class="field">
            <span>道路名称</span>
            <input readonly :value="active.name" />
          </div>

          <div class="field">
            <span>占用范围</span>
            <div class="radio-row">
              <button
                type="button"
                :class="draft.rangeMode === 'ALL' ? 'radio on' : 'radio'"
                @click="setRangeMode('ALL')"
              >
                全段
              </button>
              <button
                type="button"
                :class="draft.rangeMode === 'CUSTOM' ? 'radio on' : 'radio'"
                @click="setRangeMode('CUSTOM')"
              >
                自定义区间
              </button>
            </div>
            <DualRange
              v-if="draft.rangeMode === 'CUSTOM'"
              :min="0"
              :max="length"
              :step="10"
              :start="draft.startM"
              :end="draft.endM"
              @change="onRange"
            />
            <p class="range-text">
              {{ active.name }} {{ chainage(draft.startM) }}～{{ chainage(draft.endM) }} 约
              {{ draft.endM - draft.startM }}m
            </p>
          </div>

          <div class="field">
            <span>占道方式</span>
            <div class="radio-row">
              <button
                type="button"
                :class="draft.occupyType === 'FULL' ? 'radio on' : 'radio'"
                @click="setOccupy('FULL')"
              >
                全占
              </button>
              <button
                type="button"
                :class="draft.occupyType === 'HALF' ? 'radio on' : 'radio'"
                :disabled="!allowHalf"
                @click="setOccupy('HALF')"
              >
                半占
              </button>
            </div>
            <p v-if="!allowHalf" class="hint warn">该路段不允许半幅占道，只能选择全占。</p>
          </div>

          <div class="field">
            <span>占用时段</span>
            <div class="preset-row">
              <button
                v-for="preset in TIME_PRESETS"
                :key="preset.label"
                type="button"
                @click="set({ startTime: preset.start, endTime: preset.end })"
              >
                {{ preset.label }}
              </button>
            </div>
            <div class="time-line">
              <select
                :value="value.startTime"
                @change="set({ startTime: ($event.target as HTMLSelectElement).value })"
              >
                <option v-for="item in timeOptions(false)" :key="item">{{ item }}</option>
              </select>
              <em>至</em>
              <select
                :value="value.endTime"
                @change="set({ endTime: ($event.target as HTMLSelectElement).value })"
              >
                <option
                  v-for="item in timeOptions(true).filter((t) => toMinutes(t) > toMinutes(value.startTime))"
                  :key="item"
                >
                  {{ item }}
                </option>
              </select>
            </div>
          </div>

          <label class="field">
            <span>用途</span>
            <select
              :value="value.purpose"
              @change="set({ purpose: ($event.target as HTMLSelectElement).value as FormValue['purpose'] })"
            >
              <option value="">请选择</option>
              <option v-for="item in meta.data.purposes" :key="item">{{ item }}</option>
            </select>
          </label>

          <div v-if="roadHits.length" class="banner yellow">
            <b>冲突 {{ roadHits.length }} 项，不阻断提交，请在协调会上处理</b>
            <button type="button" @click="openHits = !openHits">
              {{ openHits ? '收起' : '展开明细' }}
            </button>
            <template v-if="openHits">
              <p v-for="hit in roadHits" :key="hit.otherId">
                {{ hit.severity === 'SEVERE' ? '严重' : '一般' }} · {{ hit.otherUnit }}
                {{ hit.otherTime }} {{ hit.otherType }} {{ hit.otherPurpose }}，重叠
                {{ hit.overlapMin }} 分钟
              </p>
            </template>
          </div>

          <button type="button" class="btn primary block" @click="commit">
            {{ value.segments.some((seg) => seg.featureId === draft?.featureId) ? '更新这一段' : '确认此段' }}
          </button>
        </template>
      </BottomSheet>
    </template>
  </div>
</template>
