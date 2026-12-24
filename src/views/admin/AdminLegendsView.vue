<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useUiStore } from '@/stores/ui'
import {
  createAdminLegend,
  deleteAdminLegend,
  fetchAdminLegendOptions,
  listAdminLegends,
  setAdminLegendStatus,
  updateAdminLegend,
} from '@/api/admin'
import type { LegendOptionsVO, MapLegendVO } from '@/api/vo'
import type { LegendShape, RoadLegendTone } from '@/types'
import { ApiError } from '@/api/http'
import { adminErrorText } from '@/utils/adminFormat'
import {
  CUSTOM_SHAPE_KINDS,
  CUSTOM_SHAPE_MAX_COUNT,
  CUSTOM_SHAPE_MIN_COUNT,
  customLegendShapeValue,
  isCustomLegendShape,
  isLegendShape,
  LEGEND_SHAPES,
  legendShapeLabel,
  parseCustomLegendShape,
  type CustomShapeKind,
} from '@/utils/legendShapes'
import AdminModal from '@/components/admin/AdminModal.vue'
import AdminConfirmDialog from '@/components/admin/AdminConfirmDialog.vue'
import DeviceShapeGlyph from '@/components/map/DeviceShapeGlyph.vue'
import AppIcon from '@/components/ui/AppIcon.vue'

/**
 * 管理台「图例管理」：配置移动端占道总图、实时地图、审批详情、选择占道位置
 * 以及导出 PDF 展示的图例（名称 / 颜色 / 形状 / 绑定对象 / 启停）。
 *
 * 两类图例：
 * - 车辆图例：绑定车辆类型（汽车吊 / 天泵 / 随车吊 / 地泵 / 登高车 / 其他），决定车辆点位与图例样式；
 * - 道路图例：绑定道路状态（全幅 / 半幅 / 不占道 / 占道冲突），决定路段着色与道路图例。
 *
 * 保存后由 /api/meta 下发启用中的图例，移动端页面读取后即时生效；停用或删除后缺失的绑定
 * 由移动端内置默认样式兜底，不会让历史单据的点位消失。
 */

const ui = useUiStore()

const VEHICLE_OPTIONS = ['汽车吊', '天泵', '随车吊', '地泵', '登高车', '其他'] as const
const SHAPE_OPTIONS: { value: LegendShape; label: string }[] = LEGEND_SHAPES
const ROAD_TONE_OPTIONS: { value: RoadLegendTone; label: string }[] = [
  { value: 'FULL', label: '全幅' },
  { value: 'HALF', label: '半幅' },
  { value: 'FREE', label: '不占道' },
  { value: 'CONFLICT', label: '占道冲突' },
]
const COLOR_PRESETS = [
  '#1D4ED8',
  '#0284C7',
  '#059669',
  '#7C3AED',
  '#C026D3',
  '#6B7785',
  '#E23B3B',
  '#F0B429',
  '#2FA36B',
  '#7A45D6',
]
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/
const ROAD_TONE_LABELS = Object.fromEntries(ROAD_TONE_OPTIONS.map((item) => [item.value, item.label]))

/* -------------------------------- 列表与筛选 -------------------------------- */

const legends = ref<MapLegendVO[]>([])
const total = ref(0)
const loading = ref(false)
const loadError = ref('')
let loadSeq = 0

const keyword = ref('')
const vehicleFilter = ref('')
const typeFilter = ref<'' | 'VEHICLE' | 'ROAD'>('')
const statusFilter = ref<'' | 'true' | 'false'>('')

const filtersActive = computed(() =>
  Boolean(keyword.value.trim() || vehicleFilter.value || typeFilter.value || statusFilter.value),
)
const enabledCount = computed(() => legends.value.filter((item) => item.enabled).length)

/* ------------------------------ 可选项目录 ------------------------------ */
/**
 * 自定义与选择已有两种配置方式共用同一份选项：
 * 内置车辆类型 / 形状 / 色板 + 服务端汇总的「现有图例中已配置过的自定义项」，
 * 并合并当前列表里的值兜底（接口短暂失败时刚保存的自定义项也能立即回显）。
 */
const legendOptions = ref<LegendOptionsVO | null>(null)
let optionsSeq = 0

function mergeUniqueText(base: (string | undefined)[], extra: (string | undefined)[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of [...base, ...extra]) {
    const value = String(raw ?? '').trim()
    if (!value || seen.has(value)) continue
    seen.add(value)
    out.push(value)
  }
  return out
}

const vehicleTypeOptions = computed(() => {
  const fromLegends = legends.value
    .filter((item) => item.legendType === 'VEHICLE')
    .map((item) => item.vehicleType)
  return mergeUniqueText(
    [...(VEHICLE_OPTIONS as readonly string[]), ...(legendOptions.value?.vehicleTypes ?? [])],
    fromLegends,
  )
})

interface ShapeSelectOption {
  value: LegendShape
  label: string
  custom: boolean
}

const shapeOptions = computed<ShapeSelectOption[]>(() => {
  const out: ShapeSelectOption[] = []
  const seen = new Set<string>()
  const add = (value: string, label?: string, custom?: boolean): void => {
    const raw = String(value ?? '').trim().toLowerCase()
    if (!raw || seen.has(raw) || !isLegendShape(raw)) return
    seen.add(raw)
    out.push({
      value: raw as LegendShape,
      label: label || legendShapeLabel(raw),
      custom: custom ?? isCustomLegendShape(raw),
    })
  }
  for (const option of SHAPE_OPTIONS) add(option.value, option.label, false)
  for (const option of legendOptions.value?.shapes ?? []) {
    add(option.value, option.label, option.custom ?? isCustomLegendShape(option.value))
  }
  for (const item of legends.value) add(item.shape, item.shapeLabel)
  return out
})

const colorOptions = computed<string[]>(() => {
  const out: string[] = []
  const seen = new Set<string>()
  const add = (raw: string): void => {
    const value = String(raw ?? '').trim().toLowerCase()
    if (!HEX_COLOR.test(value) || seen.has(value)) return
    seen.add(value)
    out.push(value.toUpperCase())
  }
  for (const color of COLOR_PRESETS) add(color)
  for (const color of legendOptions.value?.colors ?? []) add(color)
  for (const item of legends.value) add(item.color)
  return out
})

async function loadOptions(): Promise<void> {
  const seq = ++optionsSeq
  try {
    const data = await fetchAdminLegendOptions()
    if (seq === optionsSeq) legendOptions.value = data
  } catch {
    /* 可选项目录加载失败不阻塞列表：仍用内置项 + 当前列表中的值兜底 */
  }
}

async function loadLegends(): Promise<void> {
  const seq = ++loadSeq
  loading.value = true
  loadError.value = ''
  try {
    const page = await listAdminLegends({
      keyword: keyword.value,
      vehicleType: vehicleFilter.value,
      legendType: typeFilter.value,
      enabled: statusFilter.value === '' ? undefined : statusFilter.value === 'true',
      page: 0,
      size: 100,
    })
    if (seq !== loadSeq) return
    legends.value = page.items
    total.value = page.total
  } catch (error) {
    if (seq !== loadSeq) return
    loadError.value = adminErrorText(error, '图例列表加载失败')
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

let keywordTimer: ReturnType<typeof setTimeout> | undefined
function onKeywordInput(): void {
  clearTimeout(keywordTimer)
  keywordTimer = setTimeout(() => {
    void loadLegends()
  }, 280)
}

function applyFilters(): void {
  clearTimeout(keywordTimer)
  void loadLegends()
}

function resetFilters(): void {
  clearTimeout(keywordTimer)
  keyword.value = ''
  vehicleFilter.value = ''
  typeFilter.value = ''
  statusFilter.value = ''
  applyFilters()
}

watch([vehicleFilter, typeFilter, statusFilter], () => {
  void loadLegends()
})

onMounted(() => {
  void loadLegends()
  void loadOptions()
})

onBeforeUnmount(() => {
  clearTimeout(keywordTimer)
})

function refreshAll(): void {
  if (loading.value || saving.value || deleteBusy.value) return
  void loadLegends()
  void loadOptions()
}

function legendTypeLabelOf(item: MapLegendVO): string {
  return item.legendTypeLabel || (item.legendType === 'ROAD' ? '道路图例' : '车辆图例')
}

function bindingOf(item: MapLegendVO): string {
  if (item.legendType === 'ROAD') {
    return item.roadToneLabel || ROAD_TONE_LABELS[item.roadTone] || item.roadTone || '—'
  }
  return item.vehicleType || '—'
}

function shapeLabelOf(item: MapLegendVO): string {
  return item.shapeLabel || legendShapeLabel(item.shape)
}

function replaceLegend(updated: MapLegendVO): void {
  const index = legends.value.findIndex((item) => item.id === updated.id)
  if (index >= 0) legends.value.splice(index, 1, updated)
}

/* ------------------------------ 新增 / 编辑弹窗 ------------------------------ */

type ConfigMode = 'existing' | 'custom'

interface LegendForm {
  legendType: 'VEHICLE' | 'ROAD'
  name: string
  color: string
  shape: LegendShape
  vehicleType: string
  roadTone: RoadLegendTone | ''
  description: string
  /** 车辆类型：选择已有 / 自定义 */
  vehicleMode: ConfigMode
  customVehicleType: string
  /** 图例形状：选择已有 / 自定义（正多边形 / 星形，数量 3~12） */
  shapeMode: ConfigMode
  customShapeKind: CustomShapeKind
  customShapeCount: number
  /** 图例颜色：选择已有色板 / 自定义取色与十六进制 */
  colorMode: ConfigMode
}

const formOpen = ref(false)
const editingId = ref<number | null>(null)
const saving = ref(false)
const formError = ref('')
const nameInput = ref<HTMLInputElement | null>(null)
const form = reactive<LegendForm>({
  legendType: 'VEHICLE',
  name: '',
  color: '#1D4ED8',
  shape: 'square',
  vehicleType: '',
  roadTone: '',
  description: '',
  vehicleMode: 'existing',
  customVehicleType: '',
  shapeMode: 'existing',
  customShapeKind: 'poly',
  customShapeCount: 6,
  colorMode: 'existing',
})
const formErrors = reactive({
  legendType: '',
  name: '',
  color: '',
  shape: '',
  vehicleType: '',
  roadTone: '',
  description: '',
})

const CUSTOM_SHAPE_COUNTS = Array.from(
  { length: CUSTOM_SHAPE_MAX_COUNT - CUSTOM_SHAPE_MIN_COUNT + 1 },
  (_, index) => CUSTOM_SHAPE_MIN_COUNT + index,
)

/** 当前表单最终要提交的车辆类型（已有选择或自定义输入） */
const effectiveVehicleType = computed(() =>
  form.vehicleMode === 'custom' ? form.customVehicleType.trim() : form.vehicleType.trim(),
)
/** 当前表单最终要提交的图例形状（已有选择或自定义形状编码） */
const effectiveShape = computed<LegendShape>(() =>
  form.shapeMode === 'custom'
    ? customLegendShapeValue(form.customShapeKind, form.customShapeCount)
    : form.shape,
)
const effectiveShapeLabel = computed(() => legendShapeLabel(effectiveShape.value))

function shapeCountText(kind: CustomShapeKind, count: number): string {
  return kind === 'poly' ? `${count} 边形` : `${count} 角星`
}

const bindingError = computed(() =>
  form.legendType === 'ROAD' ? formErrors.roadTone : formErrors.vehicleType,
)
const pickerColor = computed(() =>
  HEX_COLOR.test(form.color.trim()) ? form.color.trim().toLowerCase() : '#cbd5e1',
)
const previewColor = computed(() =>
  HEX_COLOR.test(form.color.trim()) ? form.color.trim() : '#94a3b8',
)
const previewBinding = computed(() => {
  if (form.legendType === 'ROAD') {
    const label = ROAD_TONE_LABELS[form.roadTone] ?? ''
    return label ? `道路图例 · 绑定道路状态「${label}」` : '道路图例 · 请选择绑定的道路状态'
  }
  const vehicleType = effectiveVehicleType.value
  if (vehicleType) return `车辆图例 · 绑定车辆类型「${vehicleType}」`
  return form.vehicleMode === 'custom'
    ? '车辆图例 · 请填写自定义车辆类型'
    : '车辆图例 · 请选择绑定的车辆类型'
})

function clearFormErrors(): void {
  formErrors.legendType = ''
  formErrors.name = ''
  formErrors.color = ''
  formErrors.shape = ''
  formErrors.vehicleType = ''
  formErrors.roadTone = ''
  formErrors.description = ''
  formError.value = ''
}

function focusFirstInvalid(): void {
  void nextTick(() => {
    if (formErrors.name) nameInput.value?.focus()
  })
}

function openCreate(): void {
  if (saving.value || deleteBusy.value) return
  editingId.value = null
  clearFormErrors()
  Object.assign(form, {
    legendType: 'VEHICLE',
    name: '',
    color: '#1D4ED8',
    shape: 'square',
    vehicleType: '',
    roadTone: '',
    description: '',
    vehicleMode: 'existing',
    customVehicleType: '',
    shapeMode: 'existing',
    customShapeKind: 'poly',
    customShapeCount: 6,
    colorMode: 'existing',
  })
  formOpen.value = true
  void nextTick(() => nameInput.value?.focus())
}

function openEdit(item: MapLegendVO): void {
  if (saving.value || deleteBusy.value) return
  editingId.value = item.id
  clearFormErrors()
  const legendType: 'VEHICLE' | 'ROAD' = item.legendType === 'ROAD' ? 'ROAD' : 'VEHICLE'
  const vehicleType = legendType === 'VEHICLE' ? (item.vehicleType || '').trim() : ''
  const vehicleMode: ConfigMode =
    legendType === 'ROAD' || (vehicleType && vehicleTypeOptions.value.includes(vehicleType))
      ? 'existing'
      : 'custom'
  const shapeValue: LegendShape = isLegendShape(item.shape) ? item.shape : 'square'
  const shapeMode: ConfigMode = shapeOptions.value.some((option) => option.value === shapeValue)
    ? 'existing'
    : 'custom'
  const parsedShape = parseCustomLegendShape(shapeValue)
  const color = HEX_COLOR.test(item.color) ? item.color.toUpperCase() : '#1D4ED8'
  const colorMode: ConfigMode = colorOptions.value.some(
    (option) => option.toLowerCase() === color.toLowerCase(),
  )
    ? 'existing'
    : 'custom'
  Object.assign(form, {
    legendType,
    name: item.name,
    color,
    shape: shapeValue,
    vehicleType: vehicleMode === 'existing' ? vehicleType : '',
    roadTone:
      legendType === 'ROAD' && ROAD_TONE_OPTIONS.some((option) => option.value === item.roadTone)
        ? (item.roadTone as RoadLegendTone)
        : '',
    description: item.description || '',
    vehicleMode,
    customVehicleType: vehicleType,
    shapeMode,
    customShapeKind: parsedShape?.kind ?? 'poly',
    customShapeCount: parsedShape?.count ?? 6,
    colorMode,
  })
  formOpen.value = true
  void nextTick(() => nameInput.value?.focus())
}

function closeForm(): void {
  if (saving.value) return
  formOpen.value = false
  editingId.value = null
  clearFormErrors()
}

function setVehicleMode(mode: ConfigMode): void {
  if (form.vehicleMode === mode) return
  if (mode === 'custom') {
    if (!form.customVehicleType.trim() && form.vehicleType) form.customVehicleType = form.vehicleType
  } else {
    const current = effectiveVehicleType.value
    form.vehicleType = vehicleTypeOptions.value.includes(current) ? current : ''
  }
  form.vehicleMode = mode
  formErrors.vehicleType = ''
  formError.value = ''
}

function setShapeMode(mode: ConfigMode): void {
  if (form.shapeMode === mode) return
  if (mode === 'custom') {
    const parsed = parseCustomLegendShape(effectiveShape.value)
    if (parsed) {
      form.customShapeKind = parsed.kind
      form.customShapeCount = parsed.count
    }
  } else {
    const current = effectiveShape.value
    form.shape = shapeOptions.value.some((option) => option.value === current)
      ? current
      : shapeOptions.value[0]?.value ?? 'square'
  }
  form.shapeMode = mode
  formErrors.shape = ''
  formError.value = ''
}

function setColorMode(mode: ConfigMode): void {
  if (form.colorMode === mode) return
  if (mode === 'existing') {
    const hit = colorOptions.value.find(
      (color) => color.toLowerCase() === form.color.trim().toLowerCase(),
    )
    form.color = hit || colorOptions.value[0] || COLOR_PRESETS[0]
  }
  form.colorMode = mode
  formErrors.color = ''
  formError.value = ''
}

function onCustomVehicleInput(): void {
  if (formErrors.vehicleType) formErrors.vehicleType = ''
  if (formError.value) formError.value = ''
}

function onCustomShapeChange(): void {
  if (formErrors.shape) formErrors.shape = ''
  if (formError.value) formError.value = ''
}

function pickExistingColor(color: string): void {
  form.color = color.toUpperCase()
  if (formErrors.color) formErrors.color = ''
  if (formError.value) formError.value = ''
}

function onTypeChange(): void {
  formErrors.legendType = ''
  formErrors.vehicleType = ''
  formErrors.roadTone = ''
  formError.value = ''
  // 道路图例默认用圆形色点，车辆图例默认方形；用户仍可在形状下拉自行调整
  if (form.legendType === 'ROAD' && form.shape === 'square' && form.shapeMode === 'existing') {
    form.shape = 'circle'
  }
}

function onPickerColor(event: Event): void {
  const value = (event.target as HTMLInputElement).value
  form.color = value.toUpperCase()
  if (formErrors.color) formErrors.color = ''
  if (formError.value) formError.value = ''
}

function onColorText(): void {
  if (formErrors.color) formErrors.color = ''
  if (formError.value) formError.value = ''
}

function validateForm(): boolean {
  formErrors.legendType = ''
  formErrors.name = ''
  formErrors.color = ''
  formErrors.shape = ''
  formErrors.vehicleType = ''
  formErrors.roadTone = ''
  formErrors.description = ''
  formError.value = ''

  if (form.legendType !== 'VEHICLE' && form.legendType !== 'ROAD') {
    formErrors.legendType = '请选择图例类型'
  }
  const name = form.name.trim()
  if (!name) {
    formErrors.name = '请填写图例名称'
  } else if (name.length > 20) {
    formErrors.name = '图例名称不能超过 20 字'
  } else if (
    legends.value.some(
      (item) => item.id !== editingId.value && item.name.trim().toLowerCase() === name.toLowerCase(),
    )
  ) {
    formErrors.name = '已存在同名图例，请更换名称'
  }

  if (form.legendType === 'VEHICLE') {
    const vehicleType = effectiveVehicleType.value
    if (!vehicleType) {
      formErrors.vehicleType =
        form.vehicleMode === 'custom' ? '请填写自定义车辆类型' : '请选择绑定的车辆类型'
    } else if ([...vehicleType].length > 20) {
      formErrors.vehicleType = '车辆类型名称不能超过 20 字'
    } else if (/[\u0000-\u001f\u007f]/.test(vehicleType)) {
      formErrors.vehicleType = '车辆类型名称不合法'
    }
  } else {
    if (!form.roadTone) formErrors.roadTone = '请选择绑定的道路状态'
    else if (!ROAD_TONE_OPTIONS.some((option) => option.value === form.roadTone)) {
      formErrors.roadTone = '绑定的道路状态不合法'
    }
  }

  const color = form.color.trim()
  if (!color) {
    formErrors.color = '请填写图例颜色'
  } else if (!HEX_COLOR.test(color)) {
    formErrors.color = '图例颜色应为 #RRGGBB 格式'
  }

  if (!effectiveShape.value || !isLegendShape(effectiveShape.value)) {
    formErrors.shape = '请选择图例形状'
  }
  if (form.description.trim().length > 120) {
    formErrors.description = '图例说明不能超过 120 字'
  }

  return !(
    formErrors.legendType ||
    formErrors.name ||
    formErrors.color ||
    formErrors.shape ||
    formErrors.vehicleType ||
    formErrors.roadTone ||
    formErrors.description
  )
}

/** 服务端 400 字段校验错误映射到对应控件，其余（重名 / 绑定冲突 / 其它）显示在表单底部 */
function applyServerError(error: unknown): void {
  if (error instanceof ApiError && Array.isArray(error.data)) {
    let unhandled = ''
    for (const raw of error.data as { field?: string; message?: string }[]) {
      const message = raw?.message?.trim()
      if (!message) continue
      switch (raw.field) {
        case 'legendType':
          formErrors.legendType = message
          break
        case 'name':
          formErrors.name = message
          break
        case 'color':
          formErrors.color = message
          break
        case 'shape':
          formErrors.shape = message
          break
        case 'vehicleType':
          formErrors.vehicleType = message
          break
        case 'roadTone':
          formErrors.roadTone = message
          break
        case 'description':
          formErrors.description = message
          break
        default:
          if (!unhandled) unhandled = message
      }
    }
    if (unhandled) {
      formError.value = unhandled
      return
    }
    if (
      formErrors.legendType ||
      formErrors.name ||
      formErrors.color ||
      formErrors.shape ||
      formErrors.vehicleType ||
      formErrors.roadTone ||
      formErrors.description
    ) {
      focusFirstInvalid()
      return
    }
  }
  formError.value = adminErrorText(error, '保存失败，请稍后重试')
}

async function saveForm(): Promise<void> {
  if (!formOpen.value || saving.value) return
  if (!validateForm()) {
    focusFirstInvalid()
    return
  }
  saving.value = true
  const id = editingId.value
  const payload = {
    legendType: form.legendType,
    name: form.name.trim(),
    color: form.color.trim().toLowerCase(),
    shape: effectiveShape.value,
    vehicleType: form.legendType === 'VEHICLE' ? effectiveVehicleType.value : '',
    roadTone: form.legendType === 'ROAD' ? form.roadTone : '',
    description: form.description.trim(),
  }
  try {
    const saved = id === null ? await createAdminLegend(payload) : await updateAdminLegend(id, payload)
    formOpen.value = false
    editingId.value = null
    saving.value = false
    ui.toast(id === null ? `图例「${saved.name}」已新增` : `图例「${saved.name}」已保存`)
    await Promise.all([loadLegends(), loadOptions()])
  } catch (error) {
    applyServerError(error)
    saving.value = false
  }
}

/* -------------------------------- 启停 / 删除 -------------------------------- */

const togglingId = ref<number | null>(null)

async function toggleStatus(item: MapLegendVO): Promise<void> {
  if (togglingId.value !== null || saving.value) return
  togglingId.value = item.id
  try {
    const updated = await setAdminLegendStatus(item.id, !item.enabled)
    ui.toast(updated.enabled ? `图例「${updated.name}」已启用` : `图例「${updated.name}」已停用`)
    if (statusFilter.value === '') replaceLegend(updated)
    else await loadLegends()
  } catch (error) {
    ui.toast(adminErrorText(error, '状态更新失败，请稍后重试'))
  } finally {
    togglingId.value = null
  }
}

const deleteTarget = ref<MapLegendVO | null>(null)
const deleteBusy = ref(false)

const deleteMessage = computed(() => {
  const target = deleteTarget.value
  if (!target) return ''
  const binding =
    target.legendType === 'ROAD'
      ? `道路状态「${bindingOf(target)}」`
      : `车辆类型「${bindingOf(target)}」`
  return `删除图例「${target.name}」后不可恢复，移动端与导出文件将不再展示该图例；${binding}在无启用图例时将使用默认样式兜底。确定删除吗？`
})

function askDelete(item: MapLegendVO): void {
  if (saving.value || deleteBusy.value) return
  deleteTarget.value = item
}

function closeDelete(): void {
  if (deleteBusy.value) return
  deleteTarget.value = null
}

async function runDelete(): Promise<void> {
  const target = deleteTarget.value
  if (!target || deleteBusy.value) return
  deleteBusy.value = true
  try {
    await deleteAdminLegend(target.id)
    deleteTarget.value = null
    ui.toast(`图例「${target.name}」已删除`)
    await Promise.all([loadLegends(), loadOptions()])
  } catch (error) {
    ui.toast(adminErrorText(error, '删除失败，请稍后重试'))
  } finally {
    deleteBusy.value = false
  }
}
</script>

<template>
  <Teleport defer to="#admin-header-actions">
      <button
        type="button"
        class="admin-btn"
        :disabled="loading || saving || deleteBusy"
        @click="refreshAll"
      >
        <AppIcon name="refresh" :size="15" />
        刷新
      </button>
      <button
        type="button"
        class="admin-btn primary"
        :disabled="loading || saving || deleteBusy"
        @click="openCreate"
      >
        <AppIcon name="plus" :size="15" />
        新增图例
      </button>
    </Teleport>

    <div class="admin-notice legend-notice">
      <AppIcon name="legend" :size="16" />
      <span>
        车辆图例绑定车辆类型，决定地图车辆点位与图例栏样式；道路图例绑定道路状态，决定路段着色与道路图例。
        车辆类型、图例形状与颜色均支持「选择已有」或「自定义」配置，自定义保存后会自动进入后续可选项。
        保存后移动端会通过字典接口读取启用中的图例并即时生效；停用或删除后缺失的绑定使用默认样式兜底，不会影响历史单据显示。
      </span>
    </div>

    <div v-if="loadError" class="admin-error legend-load-error">
      <AppIcon name="warn" :size="16" />
      <span>{{ loadError }}</span>
      <button type="button" class="admin-btn sm" @click="loadLegends">重试</button>
    </div>

    <section class="admin-card legend-card">
      <div class="admin-card-head legend-card-head">
        <div>
          <div class="admin-card-title">图例列表</div>
          <div class="admin-card-sub">
            共 {{ total }} 个图例 · 当前结果已启用 {{ enabledCount }} 个
          </div>
        </div>
        <div class="legend-toolbar">
          <label class="admin-search legend-search">
            <AppIcon name="search" :size="16" />
            <input
              v-model="keyword"
              type="search"
              placeholder="搜索图例名称 / 说明"
              aria-label="搜索图例"
              @input="onKeywordInput"
              @keyup.enter="applyFilters"
            />
          </label>
          <select
            v-model="vehicleFilter"
            class="admin-select"
            aria-label="按车辆类型筛选"
          >
            <option value="">全部车辆类型</option>
            <option v-for="name in vehicleTypeOptions" :key="name" :value="name">{{ name }}</option>
          </select>
          <select v-model="typeFilter" class="admin-select" aria-label="按图例类型筛选">
            <option value="">全部图例类型</option>
            <option value="VEHICLE">车辆图例</option>
            <option value="ROAD">道路图例</option>
          </select>
          <select v-model="statusFilter" class="admin-select" aria-label="按启用状态筛选">
            <option value="">全部状态</option>
            <option value="true">已启用</option>
            <option value="false">已停用</option>
          </select>
          <button
            type="button"
            class="admin-btn sm"
            :disabled="!filtersActive || loading"
            @click="resetFilters"
          >
            重置筛选
          </button>
        </div>
      </div>

      <div v-if="loading && legends.length === 0" class="admin-empty">正在加载图例…</div>
      <div v-else-if="!loading && legends.length === 0" class="admin-empty legend-empty">
        <p>{{ filtersActive ? '没有符合筛选条件的图例' : '暂未配置图例' }}</p>
        <div class="legend-empty-actions">
          <button v-if="filtersActive" type="button" class="admin-btn sm" @click="resetFilters">
            清空筛选
          </button>
          <button v-else type="button" class="admin-btn sm primary" @click="openCreate">
            <AppIcon name="plus" :size="14" />
            新增图例
          </button>
        </div>
      </div>
      <div v-else class="admin-table-wrap">
        <table class="admin-table legend-table">
          <thead>
            <tr>
              <th>图例预览</th>
              <th>图例名称</th>
              <th>类型</th>
              <th>绑定对象</th>
              <th>颜色</th>
              <th>形状</th>
              <th>状态</th>
              <th class="col-actions">操作</th>
            </tr>
          </thead>
          <tbody :class="{ 'is-loading': loading }">
            <tr
              v-for="item in legends"
              :key="item.id"
              class="legend-item"
              :class="{ 'is-off': !item.enabled }"
              :data-legend-id="item.id"
            >
              <td>
                <span class="legend-preview-chip legend-preview-cell">
                  <DeviceShapeGlyph :shape="item.shape" :color="item.color" />
                  <span class="legend-preview-text">{{ item.name }}</span>
                </span>
              </td>
              <td>
                <div class="admin-cell-main legend-name">{{ item.name }}</div>
                <div class="admin-cell-sub legend-desc" :title="item.description">
                  {{ item.description || '暂无说明' }}
                </div>
              </td>
              <td>
                <span class="admin-tag" :class="item.legendType === 'ROAD' ? 'amber' : 'blue'">
                  {{ legendTypeLabelOf(item) }}
                </span>
              </td>
              <td>
                <span class="legend-bind-cell">
                  <small>{{ item.legendType === 'ROAD' ? '道路状态' : '车辆类型' }}</small>
                  <b>{{ bindingOf(item) }}</b>
                </span>
              </td>
              <td>
                <span class="legend-color-cell">
                  <i :style="{ background: item.color }" />
                  <code>{{ item.color.toUpperCase() }}</code>
                </span>
              </td>
              <td>
                <span class="legend-shape-cell">
                  <DeviceShapeGlyph :shape="item.shape" :color="item.color" />
                  {{ shapeLabelOf(item) }}
                </span>
              </td>
              <td>
                <div class="admin-switch-cell">
                  <button
                    type="button"
                    class="admin-switch"
                    :class="{ on: item.enabled }"
                    role="switch"
                    :aria-checked="item.enabled"
                    :aria-label="`${item.enabled ? '停用' : '启用'}图例 ${item.name}`"
                    :disabled="togglingId !== null || saving || deleteBusy"
                    @click="toggleStatus(item)"
                  ></button>
                  <span class="admin-status-text" :class="item.enabled ? 'on' : 'off'">
                    {{ item.enabled ? '已启用' : '已停用' }}
                  </span>
                </div>
              </td>
              <td class="col-actions">
                <div class="admin-row-actions">
                  <button
                    type="button"
                    class="admin-btn sm primary-ghost"
                    :disabled="saving || deleteBusy"
                    @click="openEdit(item)"
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    class="admin-btn sm danger"
                    :disabled="saving || deleteBusy || togglingId !== null"
                    @click="askDelete(item)"
                  >
                    删除
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <AdminModal
      :open="formOpen"
      :title="editingId === null ? '新增图例' : '编辑图例'"
      :width="680"
      @close="closeForm"
    >
      <div id="legend-form" class="admin-form-grid legend-form">
        <label class="admin-field" :class="{ 'has-error': formErrors.legendType }">
          <span>图例类型 <em class="legend-required">*</em></span>
          <select
            id="legend-type"
            v-model="form.legendType"
            class="admin-select"
            aria-label="图例类型"
            @change="onTypeChange"
          >
            <option value="VEHICLE">车辆图例</option>
            <option value="ROAD">道路图例</option>
          </select>
          <small v-if="formErrors.legendType" class="legend-field-error" role="alert">
            {{ formErrors.legendType }}
          </small>
          <small v-else>车辆图例用于车型点位与图例栏；道路图例用于全幅 / 半幅等道路状态</small>
        </label>

        <div class="admin-field" :class="{ 'has-error': bindingError }">
          <div class="legend-field-head">
            <span>
              {{ form.legendType === 'VEHICLE' ? '绑定车辆类型' : '绑定道路状态' }}
              <em class="legend-required">*</em>
            </span>
            <div
              v-if="form.legendType === 'VEHICLE'"
              class="admin-tabs legend-mode-tabs"
              role="group"
              aria-label="车辆类型配置方式"
            >
              <button
                type="button"
                :class="{ on: form.vehicleMode === 'existing' }"
                :aria-pressed="form.vehicleMode === 'existing'"
                @click="setVehicleMode('existing')"
              >
                选择已有
              </button>
              <button
                type="button"
                :class="{ on: form.vehicleMode === 'custom' }"
                :aria-pressed="form.vehicleMode === 'custom'"
                @click="setVehicleMode('custom')"
              >
                自定义
              </button>
            </div>
          </div>
          <template v-if="form.legendType === 'VEHICLE'">
            <select
              v-if="form.vehicleMode === 'existing'"
              id="legend-vehicle"
              v-model="form.vehicleType"
              class="admin-select"
              aria-label="绑定车辆类型"
              @change="formErrors.vehicleType = ''; formError = ''"
            >
              <option value="">请选择车辆类型</option>
              <option v-for="name in vehicleTypeOptions" :key="name" :value="name">{{ name }}</option>
            </select>
            <input
              v-else
              id="legend-vehicle-custom"
              v-model="form.customVehicleType"
              class="admin-input"
              type="text"
              maxlength="20"
              placeholder="请输入车辆类型名称，如 曲臂车"
              autocomplete="off"
              aria-label="自定义车辆类型"
              @input="onCustomVehicleInput"
            />
          </template>
          <select
            v-else
            id="legend-road"
            v-model="form.roadTone"
            class="admin-select"
            aria-label="绑定道路状态"
          >
            <option value="">请选择道路状态</option>
            <option v-for="tone in ROAD_TONE_OPTIONS" :key="tone.value" :value="tone.value">
              {{ tone.label }}
            </option>
          </select>
          <small v-if="bindingError" class="legend-field-error" role="alert">{{ bindingError }}</small>
          <small v-else-if="form.legendType === 'ROAD'">
            每个绑定对象同时只能存在一条启用图例，启用新图例前请先停用原图例
          </small>
          <small v-else-if="form.vehicleMode === 'custom'">
            自定义车辆类型保存后会加入已有选项，后续图例可直接选择
          </small>
          <small v-else>每个绑定对象同时只能存在一条启用图例；自定义类型保存后也会进入可选列表</small>
        </div>

        <label class="admin-field" :class="{ 'has-error': formErrors.name }">
          <span>图例名称 <em class="legend-required">*</em></span>
          <input
            id="legend-name"
            ref="nameInput"
            v-model="form.name"
            class="admin-input"
            type="text"
            placeholder="如 汽车吊"
            maxlength="20"
            autocomplete="off"
            @input="formErrors.name = ''; formError = ''"
          />
          <div class="legend-field-foot">
            <small v-if="formErrors.name" class="legend-field-error" role="alert">
              {{ formErrors.name }}
            </small>
            <small v-else>展示在移动端图例栏与导出文件，同类型内不可重名</small>
            <small class="legend-counter">{{ form.name.trim().length }}/20</small>
          </div>
        </label>

        <div class="admin-field" :class="{ 'has-error': formErrors.shape }">
          <div class="legend-field-head">
            <span>形状 <em class="legend-required">*</em></span>
            <div class="admin-tabs legend-mode-tabs" role="group" aria-label="图例形状配置方式">
              <button
                type="button"
                :class="{ on: form.shapeMode === 'existing' }"
                :aria-pressed="form.shapeMode === 'existing'"
                @click="setShapeMode('existing')"
              >
                选择已有
              </button>
              <button
                type="button"
                :class="{ on: form.shapeMode === 'custom' }"
                :aria-pressed="form.shapeMode === 'custom'"
                @click="setShapeMode('custom')"
              >
                自定义
              </button>
            </div>
          </div>
          <select
            v-if="form.shapeMode === 'existing'"
            id="legend-shape"
            v-model="form.shape"
            class="admin-select"
            aria-label="图例形状"
            @change="formErrors.shape = ''; formError = ''"
          >
            <option v-for="option in shapeOptions" :key="option.value" :value="option.value">
              {{ option.label }}{{ option.custom ? '（自定义）' : '' }}
            </option>
          </select>
          <div v-else class="legend-shape-builder">
            <div class="legend-shape-controls">
              <select
                id="legend-shape-kind"
                v-model="form.customShapeKind"
                class="admin-select"
                aria-label="自定义形状类型"
                @change="onCustomShapeChange"
              >
                <option v-for="kind in CUSTOM_SHAPE_KINDS" :key="kind.value" :value="kind.value">
                  {{ kind.label }}
                </option>
              </select>
              <select
                id="legend-shape-count"
                v-model.number="form.customShapeCount"
                class="admin-select"
                aria-label="自定义形状边数或角数"
                @change="onCustomShapeChange"
              >
                <option v-for="count in CUSTOM_SHAPE_COUNTS" :key="count" :value="count">
                  {{ shapeCountText(form.customShapeKind, count) }}
                </option>
              </select>
            </div>
            <span class="legend-shape-badge" :title="`形状编码 ${effectiveShape}`">
              <DeviceShapeGlyph :shape="effectiveShape" :color="previewColor" />
              {{ effectiveShapeLabel }}
              <code>{{ effectiveShape }}</code>
            </span>
          </div>
          <small v-if="formErrors.shape" class="legend-field-error" role="alert">
            {{ formErrors.shape }}
          </small>
          <small v-else-if="form.shapeMode === 'custom'">
            自定义形状保存后会加入已有形状选项，后续图例可直接选择
          </small>
          <small v-else>图例符号与地图车辆点位使用同一形状；自定义形状保存后也会进入可选项</small>
        </div>

        <div class="admin-field full" :class="{ 'has-error': formErrors.color }">
          <div class="legend-field-head">
            <span>颜色 <em class="legend-required">*</em></span>
            <div class="admin-tabs legend-mode-tabs" role="group" aria-label="图例颜色配置方式">
              <button
                type="button"
                :class="{ on: form.colorMode === 'existing' }"
                :aria-pressed="form.colorMode === 'existing'"
                @click="setColorMode('existing')"
              >
                选择已有
              </button>
              <button
                type="button"
                :class="{ on: form.colorMode === 'custom' }"
                :aria-pressed="form.colorMode === 'custom'"
                @click="setColorMode('custom')"
              >
                自定义
              </button>
            </div>
          </div>
          <div v-if="form.colorMode === 'existing'" class="legend-color-existing">
            <div class="admin-color-presets legend-color-grid">
              <button
                v-for="color in colorOptions"
                :key="color"
                type="button"
                class="admin-color-swatch"
                :class="{ on: form.color.trim().toLowerCase() === color.toLowerCase() }"
                :style="{ background: color }"
                :title="color"
                :aria-label="`使用颜色 ${color}`"
                :aria-pressed="form.color.trim().toLowerCase() === color.toLowerCase()"
                @click="pickExistingColor(color)"
              ></button>
            </div>
            <span class="legend-color-current">
              当前
              <i :style="{ background: previewColor }" />
              <code id="legend-color-current">{{ form.color.trim().toUpperCase() }}</code>
            </span>
          </div>
          <div v-else class="admin-color-row legend-color-row">
            <input
              class="admin-color-input"
              type="color"
              :value="pickerColor"
              aria-label="选择图例颜色"
              @input="onPickerColor"
            />
            <input
              id="legend-color"
              v-model="form.color"
              class="admin-input legend-color-text"
              type="text"
              maxlength="7"
              placeholder="#1D4ED8"
              autocomplete="off"
              spellcheck="false"
              aria-label="图例颜色十六进制值"
              @input="onColorText"
            />
          </div>
          <small v-if="formErrors.color" class="legend-field-error" role="alert">
            {{ formErrors.color }}
          </small>
          <small v-else-if="form.colorMode === 'custom'">
            请输入 #RRGGBB 十六进制色值或使用取色器；自定义颜色保存后会加入已有色板
          </small>
          <small v-else>点击色块选择已有颜色；自定义颜色保存后也会出现在色板中</small>
        </div>

        <label class="admin-field full" :class="{ 'has-error': formErrors.description }">
          <span>说明</span>
          <textarea
            id="legend-desc"
            v-model="form.description"
            class="admin-textarea"
            rows="2"
            maxlength="120"
            placeholder="可选：说明该图例的适用车型或使用场景"
            @input="formErrors.description = ''; formError = ''"
          ></textarea>
          <small v-if="formErrors.description" class="legend-field-error" role="alert">
            {{ formErrors.description }}
          </small>
          <small v-else>选填，最多 120 字</small>
        </label>

        <div class="legend-preview-box full">
          <div class="legend-preview-head">
            <span>移动端展示预览</span>
            <small>{{ previewBinding }}</small>
          </div>
          <div class="legend-preview-stage">
            <span class="legend-preview-chip legend-preview-large">
              <DeviceShapeGlyph :shape="effectiveShape" :color="previewColor" />
              <span class="legend-preview-text">{{ form.name.trim() || '图例名称' }}</span>
            </span>
            <small>
              当前形状：{{ effectiveShapeLabel }}（{{ effectiveShape }}） · 颜色：{{ form.color.trim().toUpperCase() }}；
              保存后同步到移动端页面与导出文件
            </small>
          </div>
        </div>
      </div>

      <p v-if="formError" class="admin-form-error" role="alert">{{ formError }}</p>

      <template #footer>
        <button type="button" class="admin-btn" :disabled="saving" @click="closeForm">取消</button>
        <button type="button" class="admin-btn primary" :disabled="saving" @click="saveForm">
          {{ saving ? '保存中…' : editingId === null ? '新增图例' : '保存修改' }}
        </button>
      </template>
    </AdminModal>

    <AdminConfirmDialog
      :open="deleteTarget !== null"
      title="删除图例"
      :message="deleteMessage"
      confirm-text="确认删除"
      danger
      :busy="deleteBusy"
      @confirm="runDelete"
      @close="closeDelete"
    />
</template>
