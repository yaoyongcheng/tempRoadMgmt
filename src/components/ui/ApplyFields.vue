<script setup lang="ts">
import { computed } from 'vue'
import type { Application, MapFeature } from '@/types'
import { occupyText, roadNames, segmentOccupySummary } from '@/utils/format'
import { formatStamp } from '@/utils/time'
import StatusPill from './StatusPill.vue'

/** 列表卡片主体：占道类型 / 单号 / 状态 + 四行关键信息 */
const props = defineProps<{
  app: Application
  features: MapFeature[]
  conflict?: boolean
}>()

const occupy = computed(() => {
  if (props.app.occupyText) return props.app.occupyText
  const summary = segmentOccupySummary(props.app.segments)
  return summary === '未选路段' ? occupyText(props.app.defaultOccupy) : summary
})

const slotText = computed(() => {
  if (props.app.slotText) return props.app.slotText
  const [, month, day] = props.app.date.split('-')
  return `${month}-${day} ${props.app.startTime}-${props.app.endTime}`
})

const roadText = computed(() => props.app.roadNamesText || roadNames(props.app.segments, props.features))

const applyTime = computed(() => {
  const iso = props.app.submittedAt || props.app.createdAt
  return iso ? formatStamp(iso) : '—'
})
</script>

<template>
  <div class="apply-card-hd">
    <span class="apply-level">{{ occupy }}</span>
    <b class="apply-code">{{ app.code }}</b>
    <span v-if="conflict" class="apply-conflict">冲突</span>
    <StatusPill :status="app.status" />
  </div>
  <p class="apply-row">
    <span>占道道路：</span>
    <b>{{ roadText }}</b>
  </p>
  <p class="apply-row">
    <span>占道时段：</span>
    <b>{{ slotText }}</b>
  </p>
  <p class="apply-row">
    <span>申请单位：</span>
    <b>{{ app.applicantUnit }}</b>
  </p>
  <p class="apply-row">
    <span>申请时间：</span>
    <b>{{ applyTime }}</b>
  </p>
</template>
