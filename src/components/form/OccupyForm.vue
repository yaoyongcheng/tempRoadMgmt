<script setup lang="ts">
import { computed, ref } from 'vue'
import type { FormValue, SafetyMeasure, VehicleType } from '@/types'
import { useMapStore } from '@/stores/map'
import { useMetaStore } from '@/stores/meta'
import { useUiStore } from '@/stores/ui'
import {
  TIME_PRESETS,
  isShiftClosed,
  nextDateISO,
  shiftCycleStarts,
  shiftCycleWindow,
  shiftDateIssue,
  shiftWindowText,
  timeOptions,
  todayISO,
  toMinutes,
  windowSpanText,
} from '@/utils/time'
import { stopSpan } from '@/utils/form'
import { roadNames } from '@/utils/format'
import BottomSheet from '@/components/ui/BottomSheet.vue'
import CountStepper from './CountStepper.vue'
import FormDot from './FormDot.vue'

/**
 * 占道申请表单（新建 / 修改 / 管理员编辑 / 总图补录共用）
 *
 * withMap=true（劳务端新建 / 一键新建 / 继续填写）：按设计稿只保留 8 行——申请单位、联系人、
 * 联系电话（来自账号，只读锁定）、申请时段（选周期：某日 18:00 → 次日 18:00）、
 * 占道时间（只读，取选段页所有车辆的最早开始 ~ 最晚结束）、占道位置（转地图选段）、
 * 申请原因、安全措施。占道类型随选段带出，车辆在选段页录入，都不再占表单行。
 *
 * withMap=false（管理员编辑 / 总图补录）：沿用完整表单，字段不受影响。
 */
const props = withDefaults(
  defineProps<{
    value: FormValue
    lockDate?: boolean
    showPurpose?: boolean
    withMap?: boolean
    /** 日期不可改时的提示 */
    dateHint?: string
  }>(),
  { lockDate: false, showPurpose: true, withMap: false, dateHint: '仅可申请当日' },
)

const emit = defineEmits<{ 'update:value': [value: FormValue]; pick: [] }>()

const map = useMapStore()
const meta = useMetaStore()
const ui = useUiStore()

const ends = computed(() =>
  timeOptions(true).filter((item) => toMinutes(item) > toMinutes(props.value.startTime)),
)

/* ------------------------------ 申请时段 / 占道时间 ------------------------------ */

/** 申请时段周期弹层 */
const cycleOpen = ref(false)

/** 可选周期：18:00 前含昨日，18:00 后从今日起，最远后天；结束日当天 16:00 后关闭 */
const cycles = ref<{ date: string; closed: boolean; endsToday: boolean }[]>([])

function openCycle(): void {
  const now = new Date()
  const today = todayISO(now)
  cycles.value = shiftCycleStarts(now).map((date) => ({
    date,
    closed: isShiftClosed(date, now),
    endsToday: nextDateISO(date) === today,
  }))
  // 还没有申请时段时，进来就落在第一个可选周期上（第一个已关闭则顺延到下一个）：
  // 选中即回填，用户不点直接「关闭」也算选好了
  if (!props.value.date) {
    const first = cycles.value.find((item) => !item.closed)
    if (first) applyCycle(first.date)
  }
  cycleOpen.value = true
}

/** 只写申请时段（日期 + 次日），钟点恒为 18:00–18:00 */
function applyCycle(date: string): void {
  set({ date, endDate: nextDateISO(date) })
}

/**
 * 点周期：校验通过才关面板并回填。
 *
 * 占道时间不在这里预填 —— 它由选段页里所有车辆的最早开始/最晚结束算出来，
 * 没有车辆时就是空态「选择占道位置后自动生成」。
 */
function pickCycle(date: string): void {
  const issue = shiftDateIssue(date)
  if (issue) {
    ui.toast(issue)
    return
  }
  cycleOpen.value = false
  // 只写申请时段：占道时间由车辆汇总而来（占道时间那一行直接读车辆），
  // 已有车辆时换周期不用动它们，进选段页会自动夹到新窗口里
  applyCycle(date)
}

/** 有申请时段才允许去选占道位置（设计稿：请先选择申请时段） */
const hasShift = computed(() => Boolean(props.value.date))

/** 申请时段副标题：共 24 小时 / 今日 16:00 前可申请 */
const shiftHint = computed(() => {
  if (!props.value.date) return ''
  return nextDateISO(props.value.date) === todayISO() ? '今日 16:00 前可申请' : '共 24 小时'
})

/**
 * 占道时间 = 选段页里所有车辆的最早开始 ~ 最晚结束（只读，不手动填）。
 * 还没放车辆时留空，只给一句说明。
 */
const occupyLine = computed(() => {
  if (!props.value.date) return ''
  const span = stopSpan(props.value)
  if (!span) return ''
  return windowSpanText(shiftCycleWindow(props.value.date), span.startTime, span.endTime)
})

function openPick(): void {
  if (!hasShift.value && props.withMap) {
    ui.toast('请先选择申请时段')
    return
  }
  emit('pick')
}

function set(patch: Partial<FormValue>): void {
  emit('update:value', { ...props.value, ...patch })
}

function pickOccupy(type: 'FULL' | 'HALF'): void {
  const segments = props.value.segments.map((seg) => {
    const feature = map.features.find((item) => item.id === seg.featureId)
    return { ...seg, occupyType: feature?.props.allowHalf === false ? 'FULL' : type }
  })
  set({ defaultOccupy: type, segments })
}

function onVehicleType(index: number, value: string): void {
  const vehicles = props.value.vehicles.slice()
  vehicles[index] = { ...vehicles[index], type: value as VehicleType | '' }
  set({ vehicles })
}

function setVehicleCount(index: number, count: number): void {
  const vehicles = props.value.vehicles.slice()
  vehicles[index] = { ...vehicles[index], count }
  set({ vehicles })
}

function onVehicleNote(index: number, value: string): void {
  const vehicles = props.value.vehicles.slice()
  vehicles[index] = { ...vehicles[index], note: value }
  set({ vehicles })
}

function removeVehicle(index: number): void {
  set({ vehicles: props.value.vehicles.filter((_, i) => i !== index) })
}

function addVehicle(): void {
  set({ vehicles: [...props.value.vehicles, { type: '', count: 1 }] })
}

function toggleSafety(name: string): void {
  const key = name as SafetyMeasure
  const on = props.value.safety.includes(key)
  set({
    safety: on
      ? props.value.safety.filter((item) => item !== key)
      : [...props.value.safety, key],
  })
}
</script>

<template>
  <!-- 劳务端：与设计稿一致的紧凑表单 -->
  <div v-if="withMap" class="form-sheet">
    <div class="form-row" data-field="unit">
      <span>申请单位</span>
      <b class="field-lock">{{ value.applicantUnit || '—' }}</b>
    </div>
    <div class="form-row" data-field="contact">
      <span>联系人</span>
      <b class="field-lock">{{ value.contact || '—' }}</b>
    </div>
    <div class="form-row" data-field="phone">
      <span>联系电话</span>
      <b class="field-lock">{{ value.phone || '—' }}</b>
    </div>

    <!-- 申请时段：点开选一个周期（某日 18:00 → 次日 18:00），18:00 前含昨日、
         18:00 后从今日起、最远后天；结束日当天 16:00 后该周期关闭。
         lock-date（编辑本单）时与审批详情同一句文案、同样不可改 -->
    <div v-if="lockDate" class="form-row" data-field="time">
      <span><i>*</i>申请时段</span>
      <b :class="hasShift ? 'field-lock span' : 'field-lock is-empty'">
        {{ hasShift ? shiftWindowText(value.date) : '—' }}
      </b>
    </div>
    <button v-else type="button" class="form-row" data-field="time" @click="openCycle">
      <span><i>*</i>申请时段</span>
      <b :class="['form-pick', 'shift-pick', hasShift ? 'on' : 'is-empty']">
        <span v-if="hasShift">
          {{ shiftWindowText(value.date) }}
          <em>{{ shiftHint }}</em>
        </span>
        <span v-else class="auto-window-empty">请选择周期</span>
        <em>›</em>
      </b>
    </button>

    <!-- 占道时间：只读，取选段页里所有车辆的最早开始 ~ 最晚结束，不手动填 -->
    <div class="form-row" data-field="occupy-time">
      <span>占道时间</span>
      <b :class="occupyLine ? 'field-lock span' : 'field-lock span is-empty'">
        {{ occupyLine || '选择占道位置后自动生成' }}
      </b>
    </div>

    <!-- 占道位置：必须先有申请时段，否则整行置灰并提示先选周期 -->
    <button
      type="button"
      :class="hasShift ? 'form-row' : 'form-row is-wait'"
      data-field="segment"
      @click="openPick"
    >
      <span><i>*</i>占道位置</span>
      <b :class="value.segments.length ? 'form-pick on' : 'form-pick'">
        {{
          hasShift
            ? value.segments.length
              ? roadNames(value.segments, map.features)
              : '请选择'
            : '请先选择申请时段'
        }}
        <em>›</em>
      </b>
    </button>

    <label class="form-row stack" data-field="reason">
      <span><i>*</i>申请原因</span>
      <textarea
        rows="3"
        :value="value.reason"
        placeholder="请填写申请原因"
        @input="set({ reason: ($event.target as HTMLTextAreaElement).value })"
      />
    </label>

    <div class="form-block" data-field="safety">
      <span><i>*</i>安全措施</span>
      <div class="check-grid">
        <button
          v-for="item in meta.data.safetyMeasures"
          :key="item"
          type="button"
          class="check"
          :class="{ on: value.safety.includes(item as SafetyMeasure) }"
          :aria-pressed="value.safety.includes(item as SafetyMeasure)"
          @click="toggleSafety(item)"
        >
          {{ item }}
        </button>
      </div>
    </div>

    <BottomSheet :open="cycleOpen" title="选择申请时段" @close="cycleOpen = false">
      <div class="cycle-list">
        <button
          v-for="item in cycles"
          :key="item.date"
          type="button"
          :class="value.date === item.date ? 'on' : ''"
          :disabled="item.closed"
          @click="pickCycle(item.date)"
        >
          <b>{{ shiftWindowText(item.date) }}</b>
          <em v-if="item.endsToday">今日 16:00 前可申请</em>
          <em v-else>共 24 小时</em>
        </button>
      </div>
    </BottomSheet>
  </div>

  <!-- 管理员编辑 / 总图补录：完整表单 -->
  <div v-else class="form-sheet">
    <h3>申请信息</h3>

    <label class="form-row" data-field="unit">
      <span><i>*</i>申请单位</span>
      <input
        :value="value.applicantUnit"
        placeholder="请输入"
        enterkeyhint="next"
        @input="set({ applicantUnit: ($event.target as HTMLInputElement).value })"
      />
    </label>

    <label class="form-row" data-field="contact">
      <span><i>*</i>联系人</span>
      <input
        :value="value.contact"
        placeholder="请输入"
        enterkeyhint="next"
        @input="set({ contact: ($event.target as HTMLInputElement).value })"
      />
    </label>

    <label class="form-row" data-field="phone">
      <span><i>*</i>联系电话</span>
      <input
        :value="value.phone"
        inputmode="tel"
        placeholder="请输入"
        enterkeyhint="done"
        @input="set({ phone: ($event.target as HTMLInputElement).value })"
      />
    </label>

    <div class="form-row" data-field="occupy">
      <span><i>*</i>占道类型</span>
      <div class="choice-row">
        <button
          type="button"
          :class="value.defaultOccupy === 'FULL' ? 'choice on' : 'choice'"
          @click="pickOccupy('FULL')"
        >
          <FormDot :on="value.defaultOccupy === 'FULL'" />全占
        </button>
        <button
          type="button"
          :class="value.defaultOccupy === 'HALF' ? 'choice on' : 'choice'"
          @click="pickOccupy('HALF')"
        >
          <FormDot :on="value.defaultOccupy === 'HALF'" />半占
        </button>
      </div>
    </div>

    <label class="form-row stack" data-field="reason">
      <span><i>*</i>作业内容</span>
      <textarea
        rows="3"
        :value="value.reason"
        placeholder="请输入作业内容"
        @input="set({ reason: ($event.target as HTMLTextAreaElement).value })"
      />
    </label>

    <label class="form-row">
      <span><i>*</i>申请日期</span>
      <input readonly :value="value.date" :title="lockDate ? '本单日期不可改' : dateHint" />
    </label>

    <label class="form-row" data-field="time">
      <span><i>*</i>开始时间</span>
      <select
        :value="value.startTime"
        @change="set({ startTime: ($event.target as HTMLSelectElement).value })"
      >
        <option v-for="item in timeOptions(false)" :key="item">{{ item }}</option>
      </select>
    </label>

    <label class="form-row" data-field="time">
      <span><i>*</i>结束时间</span>
      <select
        :value="value.endTime"
        @change="set({ endTime: ($event.target as HTMLSelectElement).value })"
      >
        <option v-for="item in ends" :key="item">{{ item }}</option>
      </select>
    </label>

    <div class="form-row stack">
      <span>常用时段</span>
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
    </div>

    <label v-if="showPurpose" class="form-row" data-field="purpose">
      <span><i>*</i>用途</span>
      <select
        :value="value.purpose"
        @change="set({ purpose: ($event.target as HTMLSelectElement).value as FormValue['purpose'] })"
      >
        <option value="">请选择</option>
        <option v-for="item in meta.data.purposes" :key="item">{{ item }}</option>
      </select>
    </label>

    <div class="form-block">
      <span>车辆设备</span>
      <div v-for="(line, index) in value.vehicles" :key="index" class="vehicle-row">
        <select :value="line.type" @change="onVehicleType(index, ($event.target as HTMLSelectElement).value)">
          <option value="">类型</option>
          <option v-for="item in meta.data.vehicleTypes" :key="item">{{ item }}</option>
        </select>
        <CountStepper
          :model-value="line.count"
          :label="`第 ${index + 1} 行车辆数量`"
          @update:model-value="setVehicleCount(index, $event)"
        />
        <input
          v-if="line.type === '其他'"
          placeholder="名称"
          :value="line.note || ''"
          @input="onVehicleNote(index, ($event.target as HTMLInputElement).value)"
        />
        <button type="button" aria-label="删除这一行" @click="removeVehicle(index)">删除</button>
      </div>
      <button type="button" class="text-btn" @click="addVehicle">+ 增加一行</button>
    </div>

    <div class="form-block" data-field="safety">
      <span><i>*</i>安全措施</span>
      <div class="check-grid">
        <button
          v-for="item in meta.data.safetyMeasures"
          :key="item"
          type="button"
          :class="value.safety.includes(item as SafetyMeasure) ? 'check on' : 'check'"
          @click="toggleSafety(item)"
        >
          {{ item }}
        </button>
      </div>
    </div>

    <label class="form-row stack">
      <span>备注</span>
      <textarea
        rows="2"
        :value="value.remark"
        placeholder="选填"
        @input="set({ remark: ($event.target as HTMLTextAreaElement).value })"
      />
    </label>
  </div>
</template>
