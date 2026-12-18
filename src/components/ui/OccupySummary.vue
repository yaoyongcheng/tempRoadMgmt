<script setup lang="ts">
import { computed } from 'vue'
import type { Application, MapFeature } from '@/types'
import { occupyWidthText, unitFullName } from '@/utils/format'
import { roadColorsFor, stopTimeText, viewSegments } from '@/utils/occupyView'
import { applyPeriodText, occupySpanText } from '@/utils/time'

/**
 * 占道信息汇总（对齐设计稿 ApplyCard.OccupySummary）。
 *
 * 列表卡片（带申请原因/时段）、详情页与选段页（roadsOnly，只要路段与车辆）
 * 三处共用：一条路段一个分组，路段名用路段色，下面每台车一行
 * 「车型 · 半幅/全幅 · N 辆 · 起止时间」；占道申请 / 占道审批列表额外启用
 * `countBeforeWidth`，改为「车型 N 辆 半幅/全幅 · 起止时间」。
 *
 * `unit` 只在占道审批列表用：审批要看清「谁申请的」，所以把申请单位放在
 * 申请原因之上（与详情页「申请单位 / 联系人 / 申请原因」的阅读顺序一致）。
 */
const props = withDefaults(
  defineProps<{
    app: Application
    features?: MapFeature[]
    /** 只要路段与车辆行，不重复申请原因/申请时段/占道时段 */
    roadsOnly?: boolean
    /** 在申请原因之上补一行「申请单位」 */
    unit?: boolean
    /** 路段名前加「占道位置1：」序号（占道申请 / 占道审批列表用，详情页不加） */
    positionLabel?: boolean
    /** 车辆行把「N 辆」移到车型与半幅/全幅之间（占道申请 / 占道审批列表用） */
    countBeforeWidth?: boolean
  }>(),
  { features: () => [], roadsOnly: false, unit: false, positionLabel: false, countBeforeWidth: false },
)

const colors = computed(() => roadColorsFor(props.app.segments))

const rows = computed(() => viewSegments(props.app, props.features))

const periodText = computed(() =>
  applyPeriodText({
    date: props.app.date,
    endDate: props.app.applyEndDate,
    startTime: props.app.startTime,
  }),
)

const occupyTimeText = computed(() =>
  occupySpanText({
    date: props.app.date,
    endDate: props.app.applyEndDate,
    startTime: props.app.startTime,
    endTime: props.app.endTime,
  }),
)
</script>

<template>
  <div class="occupy-summary">
    <template v-if="!roadsOnly">
      <p v-if="unit" class="apply-row">
        <span>申请单位：</span>
        <b>{{ unitFullName(app) || '—' }}</b>
      </p>
      <p class="apply-row">
        <span>申请原因：</span>
        <b>{{ app.reason?.trim() || '—' }}</b>
      </p>
      <p class="apply-row">
        <span>申请时段：</span>
        <b>{{ periodText }}</b>
      </p>
      <p class="apply-row">
        <span>占道时段：</span>
        <b>{{ occupyTimeText }}</b>
      </p>
    </template>

    <div
      v-for="(row, index) in rows"
      :key="row.featureId"
      class="point-road"
      :style="{ '--road': colors[row.featureId] || '#163a86' }"
    >
      <b>{{ positionLabel ? `占道位置${index + 1}：` : '' }}{{ row.name }}</b>
      <p v-if="!row.stops.length" class="hint">还没有车辆点位</p>
      <p v-for="stop in row.stops" :key="stop.id" :class="['stop-line', { 'stop-line-inline': countBeforeWidth }]">
        <b>{{ stop.type }}</b>
        <span v-if="countBeforeWidth" class="stop-meta">
          <i class="stop-count">{{ stop.count }} 辆</i>
          <em :class="['occupy-tag', stop.occupyType === 'FULL' ? 'full' : 'half']">
            {{ occupyWidthText(stop.occupyType) }}
          </em>
          · {{ stopTimeText(app, stop) }}
        </span>
        <span v-else>
          <em :class="['occupy-tag', stop.occupyType === 'FULL' ? 'full' : 'half']">
            {{ occupyWidthText(stop.occupyType) }}
          </em>
          · {{ stop.count }} 辆 · {{ stopTimeText(app, stop) }}
        </span>
      </p>
    </div>

    <p v-if="!rows.length" class="hint">没有占道路段信息</p>
  </div>
</template>
