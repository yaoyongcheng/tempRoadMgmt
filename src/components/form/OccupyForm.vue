<script setup lang="ts">
import { computed } from 'vue'
import type { FormValue, SafetyMeasure, VehicleType } from '@/types'
import { useMapStore } from '@/stores/map'
import { useMetaStore } from '@/stores/meta'
import { TIME_PRESETS, timeOptions, toMinutes } from '@/utils/time'
import { occupyText, roadNames } from '@/utils/format'
import AppIcon from '../ui/AppIcon.vue'
import FormDot from './FormDot.vue'

/**
 * 占道申请表单（新建 / 修改 / 管理员编辑 / 总图补录共用）
 *
 * withMap=true 时「占道位置」由地图选择页负责，类型也只能跟着已选路段走，
 * 因此作业内容、常用时段、用途这些在选路段弹层里填，避免同一字段两处入口。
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
  { lockDate: false, showPurpose: true, withMap: false, dateHint: '仅可申请次日' },
)

const emit = defineEmits<{ 'update:value': [value: FormValue]; pick: [] }>()

const map = useMapStore()
const meta = useMetaStore()

const ends = computed(() =>
  timeOptions(true).filter((item) => toMinutes(item) > toMinutes(props.value.startTime)),
)
const picked = computed(() => props.value.segments[0])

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

function onVehicleCount(index: number, value: string): void {
  const vehicles = props.value.vehicles.slice()
  vehicles[index] = { ...vehicles[index], count: Math.max(1, Number(value) || 1) }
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
  <div class="form-sheet">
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

    <button v-if="withMap" type="button" class="form-row" data-field="segment" @click="emit('pick')">
      <span><i>*</i>占道位置</span>
      <b :class="value.segments.length ? 'form-pick on' : 'form-pick'">
        {{ value.segments.length ? roadNames(value.segments, map.features) : '请选择' }}
        <AppIcon name="chevron" :size="18" />
      </b>
    </button>

    <div v-if="withMap && picked" class="form-row" data-field="occupy">
      <span><i>*</i>占道类型</span>
      <b class="form-pick on">{{ occupyText(picked.occupyType) }}</b>
    </div>

    <template v-if="!withMap">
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
    </template>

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

    <div v-if="!withMap" class="form-row stack">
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

    <label v-if="!withMap && showPurpose" class="form-row" data-field="purpose">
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
        <input
          type="number"
          min="1"
          inputmode="numeric"
          :value="line.count"
          aria-label="数量"
          @input="onVehicleCount(index, ($event.target as HTMLInputElement).value)"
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
