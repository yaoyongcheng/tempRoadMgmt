<script setup lang="ts">
import { computed } from 'vue'
import type { Application, MapFeature } from '@/types'
import { occupyText, roadNames, segmentOccupySummary, unitFullName } from '@/utils/format'
import { applyPeriodText, formatStamp, occupySpanText } from '@/utils/time'
import OccupySummary from './OccupySummary.vue'
import StatusPill from './StatusPill.vue'

/**
 * 列表卡片主体。
 *
 * - 默认（管理端工作台 / 冲突 / 总图 / 实时地图）：占道类型 + 单号 + 状态，
 *   四行「占道道路 / 申请时段 / 占道时段 / 申请单位 / 申请时间」紧凑展示。
 * - `detailed`（劳务端「占道申请」列表）：按设计稿改成
 *   「原因 / 申请时段 / 占道时段 + 路段分组车辆行」，与详情页汇总同一套渲染。
 *   占道审批列表也用这套布局，额外打开 `unit` 在原因之上补「申请单位」。
 */
const props = withDefaults(
  defineProps<{
    app: Application
    features: MapFeature[]
    conflict?: boolean
    detailed?: boolean
    /** 详细布局下补一行「申请单位」（占道审批用） */
    unit?: boolean
  }>(),
  { conflict: false, detailed: false, unit: false },
)

const occupy = computed(() => {
  if (props.app.occupyText) return props.app.occupyText
  const summary = segmentOccupySummary(props.app.segments)
  return summary === '未选路段' ? occupyText(props.app.defaultOccupy) : summary
})

const periodText = computed(() =>
  applyPeriodText({ date: props.app.date, endDate: props.app.applyEndDate, startTime: props.app.startTime }),
)

const occupyTimeText = computed(() =>
  occupySpanText({
    date: props.app.date,
    endDate: props.app.applyEndDate,
    startTime: props.app.startTime,
    endTime: props.app.endTime,
  }),
)

const roadText = computed(() => props.app.roadNamesText || roadNames(props.app.segments, props.features))

const applyTime = computed(() => {
  const iso = props.app.submittedAt || props.app.createdAt
  return iso ? formatStamp(iso) : '—'
})
</script>

<template>
  <div class="apply-card-hd">
    <span v-if="!detailed" class="apply-level">{{ occupy }}</span>
    <b class="apply-code">{{ app.code }}</b>
    <span v-if="conflict" class="apply-conflict">冲突</span>
    <StatusPill :status="app.status" />
  </div>

  <OccupySummary v-if="detailed" position-label count-before-width :app="app" :features="features" :unit="unit" />

  <template v-else>
    <p class="apply-row">
      <span>占道道路：</span>
      <b>{{ roadText }}</b>
    </p>
    <p class="apply-row">
      <span>申请时段：</span>
      <b>{{ periodText }}</b>
    </p>
    <p class="apply-row">
      <span>占道时段：</span>
      <b>{{ occupyTimeText }}</b>
    </p>
    <p class="apply-row">
      <span>申请单位：</span>
      <b>{{ unitFullName(app) || '—' }}</b>
    </p>
    <p class="apply-row">
      <span>申请时间：</span>
      <b>{{ applyTime }}</b>
    </p>
  </template>
</template>
