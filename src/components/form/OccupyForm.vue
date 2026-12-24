<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import type { FormValue, SafetyMeasure, VehicleType } from '@/types'
import { useAuthStore } from '@/stores/auth'
import { useFieldHistoryStore } from '@/stores/fieldHistory'
import { useMapStore } from '@/stores/map'
import { useMetaStore } from '@/stores/meta'
import { useReasonHistoryStore } from '@/stores/reasonHistory'
import { useUiStore } from '@/stores/ui'
import {
  TIME_PRESETS,
  monthDayText,
  nextDateISO,
  shiftCycleStarts,
  shiftCycleWindow,
  shiftDateIssue,
  timeOptions,
  toMinutes,
  windowSpanText,
} from '@/utils/time'
import { UNIT_SHORT_MAX, limitUnitShort, stopSpan } from '@/utils/form'
import { roadNames } from '@/utils/format'
import { reasonHistoryStorageKey } from '@/utils/reasonHistory'
import CountStepper from './CountStepper.vue'
import FieldSuggestInput from './FieldSuggestInput.vue'
import FormDot from './FormDot.vue'

/**
 * 占道申请表单（新建 / 修改 / 管理员编辑 / 总图补录共用）
 *
 * withMap=true（劳务端新建 / 一键新建 / 继续填写）：按设计稿只保留 8 行——申请单位（可改，
 * 限 4 个字）、联系人、联系电话（均可改，带历史填写模糊匹配提示）、申请时段（选周期：某日 18:00 → 次日 18:00）、
 * 占道时段（只读，取选段页所有车辆的最早开始 ~ 最晚结束）、占道位置（转地图选段）、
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

const auth = useAuthStore()
const map = useMapStore()
const meta = useMetaStore()
const ui = useUiStore()
const reasonStore = useReasonHistoryStore()
const fieldHistory = useFieldHistoryStore()

/* --------------------- 申请单位 / 联系人 / 联系电话历史提示 --------------------- */

const unitSuggestions = computed(() => fieldHistory.unitShorts)
const applicantUnitSuggestions = computed(() => fieldHistory.applicantUnits)
const contactSuggestions = computed(() => fieldHistory.contacts)
const phoneSuggestions = computed(() => fieldHistory.phones)

/* ------------------------------ 申请原因历史 ------------------------------ */

/** 当前用户最近使用的申请原因（服务端按用户保存，最新在前，最多 5 条） */
const reasonHistory = computed(() => reasonStore.items)

function onStorage(event: StorageEvent): void {
  const key = reasonHistoryStorageKey(auth.user?.id)
  if (!key || event.key === key) void reasonStore.load()
}

onMounted(() => {
  // 每次进入页面都向服务端拉取最新历史，换浏览器 / 设备也能看到
  void reasonStore.load()
  // 申请单位 / 联系人 / 联系电话历史填写记录（模糊匹配候选项，仅作辅助提示）
  void fieldHistory.load()
  // 占道区域选项（A/B/C/D 片区及其道路范围）；管理台调整后重新进入即可拿到最新划分
  void map.loadDistricts()
  window.addEventListener('storage', onStorage)
})

onBeforeUnmount(() => {
  window.removeEventListener('storage', onStorage)
})

/* 多选：按选择顺序用逗号回填；再次点击已选项 / 手动删除文本时同步取消选中 */
const REASON_SEPARATOR = '，'

function isReasonSeparator(ch: string | undefined): boolean {
  return ch === '，' || ch === ','
}

/** 从当前原因文本里按出现顺序识别已选中的历史原因（兼容原因文本自身带逗号） */
function extractSelectedReasons(text: string, history: string[]): string[] {
  if (!text.trim() || !history.length) return []
  const sorted = [...history].sort((a, b) => b.length - a.length)
  const found: string[] = []
  let pos = 0
  while (pos < text.length) {
    while (pos < text.length && (isReasonSeparator(text[pos]) || /\s/.test(text[pos]))) pos += 1
    if (pos >= text.length) break
    const matched = sorted.find((item) => matchesReasonAt(text, pos, item))
    if (matched) {
      found.push(matched)
      pos += matched.length
      continue
    }
    // 跳过手填的未知片段，到下一个逗号后再找
    let next = pos
    while (next < text.length && !isReasonSeparator(text[next])) next += 1
    if (next >= text.length) break
    pos = next + 1
  }
  return found
}

function matchesReasonAt(text: string, pos: number, item: string): boolean {
  if (!item || !text.startsWith(item, pos)) return false
  const next = pos + item.length
  return next === text.length || isReasonSeparator(text[next]) || /\s/.test(text[next])
}

/** 取消某个历史原因：只清掉文本中对应的那一段，保留手填的其他内容 */
function removeReasonFromText(text: string, item: string): string {
  let pos = 0
  while (pos <= text.length - item.length) {
    const at = text.indexOf(item, pos)
    if (at < 0) return text
    const before = at === 0 ? undefined : text[at - 1]
    const after = at + item.length >= text.length ? undefined : text[at + item.length]
    const boundaryBefore = at === 0 || isReasonSeparator(before) || /\s/.test(before ?? '')
    const boundaryAfter = after === undefined || isReasonSeparator(after) || /\s/.test(after)
    if (boundaryBefore && boundaryAfter) {
      const end = at + item.length
      if (at > 0) {
        // 连同前面的分隔符（及其前空白）一起移除
        let start = at
        while (start > 0 && /\s/.test(text[start - 1])) start -= 1
        if (start > 0 && isReasonSeparator(text[start - 1])) start -= 1
        return (text.slice(0, start) + text.slice(end)).trim()
      }
      // 位于开头：连同后面的分隔符与空白一起移除
      let tail = end
      while (tail < text.length && (isReasonSeparator(text[tail]) || /\s/.test(text[tail]))) tail += 1
      return text.slice(tail).trim()
    }
    pos = at + 1
  }
  return text
}

/** 选中历史原因：按选择顺序追加到原因末尾，多个用中文逗号隔开 */
function appendReasonText(text: string, item: string): string {
  const base = text.trim().replace(/[，,]\s*$/, '')
  return base ? `${base}${REASON_SEPARATOR}${item}` : item
}

const selectedReasons = computed(() => extractSelectedReasons(props.value.reason, reasonHistory.value))

function isReasonSelected(item: string): boolean {
  return selectedReasons.value.includes(item)
}

function toggleReason(item: string): void {
  if (isReasonSelected(item)) {
    set({ reason: removeReasonFromText(props.value.reason, item) })
    return
  }
  set({ reason: appendReasonText(props.value.reason, item) })
}

const ends = computed(() =>
  timeOptions(true).filter((item) => toMinutes(item) > toMinutes(props.value.startTime)),
)

/* ------------------------------ 申请时段 / 占道时段 ------------------------------ */

/**
 * 申请时段 tab：一行两个周期按钮（与占道总图的班次 tab 同款）。
 *
 * - 新建：给出最早的两个可选周期（沿用 shiftCycleStarts 规则，18:00 前含昨日）；
 * - 编辑本单：以单据当前周期及其次日为两个 tab，保持原选择不动，也可切到次日。
 */
const shiftTabs = computed(() => {
  const now = new Date()
  const dates = props.lockDate
    ? props.value.date
      ? [props.value.date, nextDateISO(props.value.date)]
      : shiftCycleStarts(now)
    : shiftCycleStarts(now)
  return dates.map((date) => ({
    date,
    start: `${monthDayText(date)} 18:00`,
    end: `至 ${monthDayText(nextDateISO(date))} 18:00`,
  }))
})

/** 只写申请时段（日期 + 次日），钟点恒为 18:00–18:00 */
function applyCycle(date: string): void {
  set({ date, endDate: nextDateISO(date) })
}

/**
 * 点周期 tab：已经是当前周期就不动；否则校验通过后回填。
 *
 * 占道时段不在这里预填 —— 它由选段页里所有车辆的最早开始/最晚结束算出来，
 * 没有车辆时就是空态「选择占道位置后自动生成」。
 */
function pickCycle(date: string): void {
  if (date === props.value.date) return
  const issue = shiftDateIssue(date)
  if (issue) {
    ui.toast(issue)
    return
  }
  // 只写申请时段：占道时段由车辆汇总而来（占道时段那一行直接读车辆），
  // 已有车辆时换周期不用动它们，进选段页会自动夹到新窗口里
  applyCycle(date)
}

/** 有申请时段才允许去选占道位置（设计稿：请先选择申请时段） */
const hasShift = computed(() => Boolean(props.value.date))

/** 已选择占道区域才允许去选占道位置（选后只允许选择该区域范围内的道路） */
const hasDistrict = computed(() =>
  Boolean(props.value.districtId && map.districts.some((item) => item.id === props.value.districtId)),
)

const selectedDistrict = computed(
  () => map.districts.find((item) => item.id === props.value.districtId) ?? null,
)

/**
 * 选择 / 切换占道区域：
 * 已选占道位置若不在新区域内会被移除（提示用户），随后进入地图只允许选择新区域内的道路；
 * 位于两个区域交界处的道路同时出现在两个区域的道路集合里，两个区域下都可选。
 */
function pickDistrict(id: number): void {
  if (id === props.value.districtId) return
  const district = map.districts.find((item) => item.id === id)
  if (!district) return
  const allowed = new Set(district.roadIds)
  const kept = props.value.segments.filter((seg) => allowed.has(seg.featureId))
  const removed = props.value.segments.length - kept.length
  set({
    districtId: id,
    segments: kept,
    ...(removed > 0 && kept.length === 0 ? { defaultOccupy: '' as const } : {}),
  })
  if (removed > 0) {
    ui.toast(`已切换到「${district.name}」，${removed} 条不在该区域内的占道位置已移除`)
  }
}

/**
 * 占道时段 = 选段页里所有车辆的最早开始 ~ 最晚结束（只读，不手动填）。
 * 还没放车辆时留空，只给一句说明。
 */
const occupyLine = computed(() => {
  if (!props.value.date) return ''
  const span = stopSpan(props.value)
  if (!span) return ''
  return windowSpanText(shiftCycleWindow(props.value.date), span.startTime, span.endTime)
})

function openPick(): void {
  if (!props.withMap) {
    emit('pick')
    return
  }
  if (!hasShift.value) {
    ui.toast('请先选择申请时段')
    return
  }
  if (!hasDistrict.value) {
    ui.toast('请先选择占道区域')
    return
  }
  emit('pick')
}

function set(patch: Partial<FormValue>): void {
  emit('update:value', { ...props.value, ...patch })
}

/** 申请单位最多 4 个字：输入或选中历史候选项后统一截断（粘贴 / 输入法一次带出多个字也兜底） */
function onUnitChange(value: string): void {
  set({ unitShort: limitUnitShort(value) })
}

/** 联系电话：只允许数字、+、-（与后端 phonePattern 同口径），其余字符直接忽略 */
function onPhoneChange(value: string): void {
  set({ phone: value.replace(/[^0-9+\-]/g, '').slice(0, 20) })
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

/** 车辆类型下拉：以字典最新列表为准；当前值若不在列表里（历史单据旧类型）也保留，避免显示空白 */
function vehicleTypeOptions(current?: string): string[] {
  const list = meta.data.vehicleTypes
  const value = String(current ?? '').trim()
  if (!value || list.includes(value)) return list
  return [...list, value]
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
    <div class="form-row unit-row" data-field="unit">
      <span><i>*</i>申请单位</span>
      <FieldSuggestInput
        :model-value="value.unitShort"
        :suggestions="unitSuggestions"
        placeholder="请输入（最多4个字）"
        :maxlength="UNIT_SHORT_MAX"
        aria-label="申请单位（最多4个字）"
        enterkeyhint="next"
        empty-hint="无匹配历史记录，可继续手动填写"
        @update:model-value="onUnitChange"
      />
    </div>
    <div class="form-row" data-field="contact">
      <span><i>*</i>联系人</span>
      <FieldSuggestInput
        :model-value="value.contact"
        :suggestions="contactSuggestions"
        placeholder="请输入联系人"
        :maxlength="64"
        aria-label="联系人"
        enterkeyhint="next"
        empty-hint="无匹配历史记录，可继续手动填写"
        @update:model-value="set({ contact: $event })"
      />
    </div>
    <div class="form-row" data-field="phone">
      <span><i>*</i>联系电话</span>
      <FieldSuggestInput
        :model-value="value.phone"
        :suggestions="phoneSuggestions"
        type="tel"
        inputmode="tel"
        placeholder="请输入联系电话"
        :maxlength="20"
        aria-label="联系电话"
        enterkeyhint="done"
        empty-hint="无匹配历史记录，可继续手动填写"
        @update:model-value="onPhoneChange"
      />
    </div>

    <!-- 申请时段：并排两个周期 tab（某日 18:00 → 次日 18:00），点击切换；
         新建默认按当天所处的周期选中，编辑本单保持单据原周期 -->
    <div class="form-row apply-shift-row" data-field="time">
      <span><i>*</i>申请时段</span>
      <div class="apply-shift-tabs" role="tablist" aria-label="申请时段">
        <button
          v-for="item in shiftTabs"
          :key="item.date"
          type="button"
          role="tab"
          :aria-selected="value.date === item.date"
          :class="{ on: value.date === item.date }"
          @click="pickCycle(item.date)"
        >
          <b>{{ item.start }}</b>
          <em>{{ item.end }}</em>
        </button>
      </div>
    </div>

    <!-- 占道区域：A/B/C/D 四个片区（划片区管理维护）；选后占道位置仅可选该区域道路 -->
    <div class="form-row district-row" data-field="district">
      <span><i>*</i>占道区域</span>
      <div class="district-options" role="radiogroup" aria-label="占道区域">
        <button
          v-for="district in map.districts"
          :key="district.id"
          type="button"
          role="radio"
          :aria-checked="value.districtId === district.id"
          :aria-label="`占道区域：${district.name}`"
          :class="['district-option', { on: value.districtId === district.id }]"
          :style="{ '--district-color': district.color }"
          @click="pickDistrict(district.id)"
        >
          <i aria-hidden="true"></i>
          {{ district.name }}
        </button>
        <span v-if="!map.districts.length" class="district-empty">
          {{ map.districtsLoading ? '正在加载占道区域…' : '暂无片区配置' }}
        </span>
      </div>
    </div>

    <!-- 占道时段：只读，取选段页里所有车辆的最早开始 ~ 最晚结束，不手动填 -->
    <div class="form-row" data-field="occupy-time">
      <span>占道时段</span>
      <b :class="occupyLine ? 'field-lock span' : 'field-lock span is-empty'">
        {{ occupyLine || '选择占道位置后自动生成' }}
      </b>
    </div>

    <!-- 占道位置：必须先有申请时段与占道区域，否则整行置灰并提示对应前置项 -->
    <button
      type="button"
      :class="hasShift && hasDistrict ? 'form-row' : 'form-row is-wait'"
      data-field="segment"
      @click="openPick"
    >
      <span><i>*</i>占道位置</span>
      <b :class="hasShift && hasDistrict && value.segments.length ? 'form-pick on' : 'form-pick'">
        {{
          !hasShift
            ? '请先选择申请时段'
            : !hasDistrict
              ? '请先选择占道区域'
              : value.segments.length
                ? roadNames(value.segments, map.features)
                : `请选择（${selectedDistrict?.name ?? ''}）`
        }}
        <em>›</em>
      </b>
    </button>

    <div class="form-row stack reason-row" data-field="reason">
      <span><i>*</i>申请原因</span>
      <div class="reason-box" :class="{ 'has-history': reasonHistory.length }">
        <textarea
          rows="3"
          aria-label="申请原因"
          :value="value.reason"
          :placeholder="reasonHistory.length ? '请填写申请原因，或点击下方最近使用多选填入' : '请填写申请原因'"
          @input="set({ reason: ($event.target as HTMLTextAreaElement).value })"
        />
        <div v-if="reasonHistory.length" class="reason-history">
          <div class="reason-history-head">
            <span>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M12 7v5l3 2M3.5 12a8.5 8.5 0 1 0 2.6-6.1M3 4v4h4"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              最近使用
            </span>
            <em>可多选 · 点击取消已选项</em>
          </div>
          <div class="reason-history-list">
            <button
              v-for="item in reasonHistory"
              :key="item"
              type="button"
              class="reason-chip"
              :class="{ on: isReasonSelected(item) }"
              :aria-pressed="isReasonSelected(item)"
              :aria-label="`选择或取消历史原因：${item}`"
              @click="toggleReason(item)"
            >
              <span>{{ item }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>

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
  </div>

  <!-- 管理员编辑 / 总图补录：完整表单 -->
  <div v-else class="form-sheet">
    <h3>申请信息</h3>

    <div class="form-row" data-field="unit">
      <span><i>*</i>申请单位</span>
      <FieldSuggestInput
        :model-value="value.applicantUnit"
        :suggestions="applicantUnitSuggestions"
        placeholder="请输入"
        :maxlength="128"
        aria-label="申请单位"
        enterkeyhint="next"
        @update:model-value="set({ applicantUnit: $event })"
      />
    </div>

    <div class="form-row" data-field="contact">
      <span><i>*</i>联系人</span>
      <FieldSuggestInput
        :model-value="value.contact"
        :suggestions="contactSuggestions"
        placeholder="请输入"
        :maxlength="64"
        aria-label="联系人"
        enterkeyhint="next"
        @update:model-value="set({ contact: $event })"
      />
    </div>

    <div class="form-row" data-field="phone">
      <span><i>*</i>联系电话</span>
      <FieldSuggestInput
        :model-value="value.phone"
        :suggestions="phoneSuggestions"
        type="tel"
        inputmode="tel"
        placeholder="请输入"
        :maxlength="20"
        aria-label="联系电话"
        enterkeyhint="done"
        @update:model-value="onPhoneChange"
      />
    </div>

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
          <option v-for="item in vehicleTypeOptions(line.type)" :key="item">{{ item }}</option>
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
