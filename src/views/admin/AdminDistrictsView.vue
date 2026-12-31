<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useUiStore } from '@/stores/ui'
import { useMapStore } from '@/stores/map'
import {
  addAdminDistrictAccount,
  createAdminDistrict,
  deleteAdminDistrict,
  listAdminAccounts,
  listAdminDistricts,
  removeAdminDistrictAccount,
  splitAdminDistrictRoad,
  updateAdminDistrict,
} from '@/api/admin'
import type { AdminAccountVO, DistrictAccountVO, RoadDistrictVO } from '@/api/vo'
import { adminErrorText, displayAdminTime } from '@/utils/adminFormat'
import { pointAlong, polylineLength, ratioAtPoint } from '@/utils/geometry'
import AdminConfirmDialog from '@/components/admin/AdminConfirmDialog.vue'
import SiteMapView from '@/components/map/SiteMapView.vue'
import AppIcon from '@/components/ui/AppIcon.vue'

/**
 * 管理台「划片区管理」：在地图上划分道路片区与道路范围，并绑定负责的片区经理账号。
 *
 * 道路片区 = 片区信息（名称 / 说明 / 颜色）+ 道路范围 + 绑定账号（片区经理 AREA_MANAGER）。
 * 同一道路可同时归属多个片区（位于区域交界的共用道路），每个归属片区绑定的片区经理
 * 都可管理该道路上的单据；片区经理登录移动端后，占道审批 / 占道申请列表与审核操作
 * 只对其绑定片区道路上的单据生效（由后端按首段道路归属收口）。
 */
const ui = useUiStore()
const map = useMapStore()

const LIST_SIZE = 100
const COLOR_PRESETS = [
  '#1f2937',
  '#65a30d',
  '#e11d48',
  '#f59e0b',
  '#3b7cff',
  '#1f9d62',
  '#7a45d6',
  '#0e9f9f',
]

/**
 * A/B/C/D 四个区域的边界（项目地图坐标系，与截图线框 / 项目地图道路数据对齐）。
 * 用于管理台在地图上直观区分四个区域；颜色优先取对应片区在划片区管理里维护的颜色。
 * 后端已为 A/B/C/D 片区下发 regionPoints（地图更新后按该边界重算片区道路），
 * 这里的线框仅在后端未返回边界时兜底展示。
 */
const REGION_SHAPES: Record<
  string,
  { points: [number, number][]; labelX: number; labelY: number }
> = {
  A: {
    points: [
      [-20, 14], [99, 14], [99, 256.5], [154, 256.5], [154, 266.5],
      [198, 266.5], [198, 303], [65, 303], [-20, 280],
    ],
    labelX: 64,
    labelY: 118,
  },
  B: {
    points: [
      [99, 14], [154, 14], [154, 143], [196, 143], [196, 266.5],
      [154, 266.5], [154, 256.5], [99, 256.5],
    ],
    labelX: 128,
    labelY: 92,
  },
  C: {
    points: [
      [154, 14], [243, 14], [247, 8], [259, -2], [266, 4], [261, 10],
      [253, 17], [250, 34], [250, 252], [251, 293], [196, 293], [196, 143], [154, 143],
    ],
    labelX: 228,
    labelY: 92,
  },
  D: {
    points: [
      [250, 16], [258, 14], [274, 2], [285, 16], [351, 96], [408, 213],
      [411, 232], [404, 245], [386, 264], [359, 281], [285, 290],
      [265, 290], [250, 283],
    ],
    labelX: 338,
    labelY: 172,
  },
}

/** 区域标识字母：优先取片区名首字母（A区 → A），否则按片区顺序 A/B/C/D 兜底 */
function districtLetter(name: string, fallbackIndex = 0): string {
  const match = /^([A-Za-z])/.exec(name.trim())
  if (match?.[1]) return match[1].toUpperCase()
  return String.fromCharCode(65 + Math.max(0, fallbackIndex))
}

interface EffectiveDistrict {
  id: number
  name: string
  color: string
  roadIds: string[]
  regionPoints?: [number, number][]
}
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

interface AccountOption {
  id: number
  account: string
  name: string
  role: string
  roleLabel: string
  baseRole: string
  enabled: boolean
}

interface DistrictEditor {
  id: number | null
  name: string
  description: string
  color: string
  roadIds: string[]
  accountIds: number[]
}

/* -------------------------------- 列表数据 -------------------------------- */

const districts = ref<RoadDistrictVO[]>([])
const total = ref(0)
const accounts = ref<AdminAccountVO[]>([])
const loading = ref(false)
const loadError = ref('')

const keyword = ref('')
const accountFilter = ref('')
const selectedId = ref<number | null>(null)

async function loadDistricts(): Promise<void> {
  loading.value = true
  loadError.value = ''
  try {
    const [districtPage, accountPage] = await Promise.all([
      listAdminDistricts({ page: 0, size: LIST_SIZE }),
      listAdminAccounts({ baseRole: 'AREA_MANAGER', page: 0, size: LIST_SIZE }),
    ])
    districts.value = districtPage.items
    total.value = districtPage.total
    accounts.value = accountPage.items
    if (selectedId.value === null || !districts.value.some((item) => item.id === selectedId.value)) {
      selectedId.value = districts.value[0]?.id ?? null
    }
    if (editing.value && editor.id !== null && !districts.value.some((item) => item.id === editor.id)) {
      editing.value = false
    }
    bindingAccountId.value = ''
  } catch (error) {
    loadError.value = adminErrorText(error, '道路片区加载失败')
  } finally {
    loading.value = false
  }
}

function refreshAll(): void {
  if (loading.value || saving.value || editing.value) return
  void loadDistricts()
  void map.ensure()
}

onMounted(() => {
  void map.ensure()
  void loadDistricts()
})

/* -------------------------------- 计算属性 -------------------------------- */

const accountOptions = computed<AccountOption[]>(() => {
  const lookup = new Map<number, AccountOption>()
  for (const acc of accounts.value) {
    lookup.set(acc.id, {
      id: acc.id,
      account: acc.account,
      name: acc.name,
      role: acc.role,
      roleLabel: acc.roleLabel || '片区经理',
      baseRole: acc.baseRole,
      enabled: acc.enabled,
    })
  }
  for (const district of districts.value) {
    for (const acc of district.accounts) {
      if (!lookup.has(acc.id)) {
        lookup.set(acc.id, {
          id: acc.id,
          account: acc.account,
          name: acc.name,
          role: acc.role,
          roleLabel: acc.roleLabel,
          baseRole: acc.baseRole,
          enabled: acc.enabled,
        })
      }
    }
  }
  return [...lookup.values()].sort((a, b) => a.id - b.id)
})

const accountFilterOptions = computed(() => {
  const boundIDs = new Set<number>()
  for (const district of districts.value) {
    for (const id of district.accountIds) boundIDs.add(id)
  }
  return accountOptions.value.filter(
    (acc) => acc.role === 'AREA_MANAGER' || acc.baseRole === 'AREA_MANAGER' || boundIDs.has(acc.id),
  )
})

const filteredDistricts = computed(() => {
  const needle = keyword.value.trim().toLowerCase()
  const accountValue = accountFilter.value
  return districts.value.filter((district) => {
    if (
      needle &&
      !district.name.toLowerCase().includes(needle) &&
      !district.description.toLowerCase().includes(needle)
    ) {
      return false
    }
    if (accountValue !== '' && !district.accountIds.includes(Number(accountValue))) return false
    return true
  })
})

const selectedDistrict = computed(
  () => districts.value.find((item) => item.id === selectedId.value) ?? null,
)

/**
 * 当前生效的片区划分（含编辑中的草稿）：用于地图着色、角标与道路归属判断。
 * 编辑已有片区时用草稿的颜色 / 道路覆盖该片区；新建片区时把草稿作为临时片区一起参与。
 */
const effectiveDistricts = computed<EffectiveDistrict[]>(() => {
  const list: EffectiveDistrict[] = districts.value.map((district) => {
    const active = editing.value && editor.id === district.id
    return {
      id: district.id,
      name: active ? editor.name.trim() || district.name : district.name,
      color: active ? editor.color : district.color,
      roadIds: active ? [...editor.roadIds] : [...district.roadIds],
      regionPoints: district.regionPoints,
    }
  })
  if (editing.value && editor.id === null) {
    list.push({
      id: -1,
      name: editor.name.trim() || '新建片区',
      color: editor.color,
      roadIds: [...editor.roadIds],
    })
  }
  return list
})

/** 道路 → 所属片区列表（交界道路可同时命中多个片区） */
const roadMemberships = computed(() => {
  const lookup = new Map<string, EffectiveDistrict[]>()
  for (const district of effectiveDistricts.value) {
    for (const roadId of district.roadIds) {
      const list = lookup.get(roadId) ?? []
      list.push(district)
      lookup.set(roadId, list)
    }
  }
  return lookup
})

/** 某条道路的归属片区字母列表（用于角标与共用标记） */
function membershipLetters(roadId: string, excludeId?: number): string[] {
  const list = roadMemberships.value.get(roadId) ?? []
  return list
    .filter((item) => excludeId === undefined || item.id !== excludeId)
    .map((item) => districtLetter(item.name, effectiveDistricts.value.indexOf(item)))
}

/** 详情里的共用提示：除当前片区外还归属于哪些片区 */
function otherDistrictLetters(roadId: string): string[] {
  return membershipLetters(roadId, selectedId.value ?? undefined)
}

/** 当前详情片区中与其他片区共用的道路数量 */
const selectedSharedCount = computed(() => {
  const district = selectedDistrict.value
  if (!district) return 0
  return district.roadIds.filter((id) => membershipLetters(id, district.id).length > 0).length
})

/** 编辑中的道路与哪些其他片区共用 */
function editorSharedLetters(roadId: string): string[] {
  if (!editing.value) return []
  return membershipLetters(roadId, editor.id === null ? -1 : editor.id)
}

const roadNameMap = computed(() => {
  const names = new Map<string, string>()
  for (const road of map.roads) names.set(road.id, road.name || road.id)
  for (const district of districts.value) {
    for (const road of district.roads) {
      if (road.name) names.set(road.featureId, road.name)
    }
  }
  return names
})

/**
 * 地图道路配色：按所属片区颜色着色。
 * 交界共用道路会同时命中多个片区，这里保留先命中的片区颜色，再由角标「A+B」标出共用关系。
 */
const roadColors = computed<Record<string, string>>(() => {
  const colors: Record<string, string> = {}
  for (const district of effectiveDistricts.value) {
    for (const roadId of district.roadIds) {
      if (!(roadId in colors)) colors[roadId] = district.color
    }
  }
  return colors
})

/** 路段角标：单区域显示「A」，交界共用显示「A+B」，让多归属一眼可见 */
const roadBadges = computed(() => {
  const badges: { featureId: string; text: string; color?: string }[] = []
  for (const road of map.roads) {
    const members = roadMemberships.value.get(road.id) ?? []
    if (!members.length) continue
    const letters = members.map((item) => districtLetter(item.name, effectiveDistricts.value.indexOf(item)))
    badges.push({
      featureId: road.id,
      text: letters.join('+'),
      color: letters.length > 1 ? '#475569' : members[0].color,
    })
  }
  return badges
})

/** A/B/C/D 片区边界叠加层：优先使用片区维护的边界多边形（地图更新后道路按它重算）；未配置时用内置线框兜底 */
const regionOverlays = computed(() => {
  const defaults: Record<string, string> = {
    A: '#1f2937',
    B: '#65a30d',
    C: '#e11d48',
    D: '#f59e0b',
  }
  const overlays: {
    id: string
    label: string
    color: string
    points: [number, number][]
    labelX: number
    labelY: number
  }[] = []
  const covered = new Set<string>()
  for (const district of effectiveDistricts.value) {
    const points = district.regionPoints
    if (!points || points.length < 3) continue
    const key = districtLetter(district.name)
    covered.add(key)
    const labelX = points.reduce((sum, point) => sum + point[0], 0) / points.length
    const labelY = points.reduce((sum, point) => sum + point[1], 0) / points.length
    overlays.push({ id: key, label: key, color: district.color, points, labelX, labelY })
  }
  for (const [key, shape] of Object.entries(REGION_SHAPES)) {
    if (covered.has(key)) continue
    const district = effectiveDistricts.value.find((item) => districtLetter(item.name) === key)
    overlays.push({
      id: key,
      label: key,
      color: district?.color ?? defaults[key] ?? '#3b7cff',
      points: shape.points,
      labelX: shape.labelX,
      labelY: shape.labelY,
    })
  }
  return overlays
})

const mapLegend = computed(() => {
  const items = districts.value.map((district) => {
    const active = editing.value && editor.id === district.id
    return {
      id: district.id,
      name: district.name,
      color: active ? editor.color : district.color,
      roadCount: active ? editor.roadIds.length : district.roadIds.length,
      active: editing.value ? editor.id === district.id : district.id === selectedId.value,
    }
  })
  if (editing.value && editor.id === null) {
    items.push({
      id: -1,
      name: editor.name.trim() || '新建片区',
      color: editor.color,
      roadCount: editor.roadIds.length,
      active: true,
    })
  }
  return items
})

/* ------------------------------ 新增 / 编辑 ------------------------------ */

const editing = ref(false)
const saving = ref(false)
const formError = ref('')
const editor = reactive<DistrictEditor>({
  id: null,
  name: '',
  description: '',
  color: COLOR_PRESETS[0],
  roadIds: [],
  accountIds: [],
})

function nextDistrictColor(): string {
  const used = new Set(districts.value.map((item) => item.color.toLowerCase()))
  return COLOR_PRESETS.find((color) => !used.has(color)) ??
    COLOR_PRESETS[districts.value.length % COLOR_PRESETS.length] ??
    COLOR_PRESETS[0]!
}

function startCreate(): void {
  if (saving.value) return
  if (editing.value) {
    ui.toast('请先保存或取消当前片区编辑')
    return
  }
  formError.value = ''
  splitMode.value = null
  Object.assign(editor, {
    id: null,
    name: '',
    description: '',
    color: nextDistrictColor(),
    roadIds: [],
    accountIds: [],
  })
  editing.value = true
}

function startEdit(district: RoadDistrictVO): void {
  if (saving.value) return
  if (editing.value) {
    ui.toast('请先保存或取消当前片区编辑')
    return
  }
  selectedId.value = district.id
  formError.value = ''
  splitMode.value = null
  Object.assign(editor, {
    id: district.id,
    name: district.name,
    description: district.description,
    color: HEX_COLOR.test(district.color) ? district.color.toLowerCase() : COLOR_PRESETS[0]!,
    roadIds: [...district.roadIds],
    accountIds: [...district.accountIds],
  })
  editing.value = true
}

function cancelEdit(): void {
  if (saving.value) return
  editing.value = false
  formError.value = ''
  splitMode.value = null
}

const editorAccountOptions = computed(() => {
  if (!editing.value) return []
  return accountOptions.value.filter(
    (acc) => acc.role === 'AREA_MANAGER' || acc.baseRole === 'AREA_MANAGER' || editor.accountIds.includes(acc.id),
  )
})

const editorRoadChips = computed(() => {
  if (!editing.value) return []
  return editor.roadIds.map((id) => ({
    id,
    name: roadNameMap.value.get(id) || id,
    color: editor.color,
    shared: editorSharedLetters(id),
  }))
})

function pickColor(color: string): void {
  if (!editing.value) return
  editor.color = color
}

function toggleEditorAccount(id: number): void {
  if (!editing.value) return
  editor.accountIds = editor.accountIds.includes(id)
    ? editor.accountIds.filter((item) => item !== id)
    : [...editor.accountIds, id]
}

function removeEditorRoad(id: string): void {
  if (!editing.value) return
  editor.roadIds = editor.roadIds.filter((item) => item !== id)
}

function clearEditorRoads(): void {
  if (!editing.value) return
  editor.roadIds = []
}

function validateEditor(): string {
  const name = editor.name.trim()
  if (!name) return '请填写片区名称'
  if (name.length > 64) return '片区名称不能超过 64 字'
  if (editor.description.trim().length > 255) return '片区说明不能超过 255 字'
  if (!HEX_COLOR.test(editor.color.trim())) return '片区颜色应为 #RRGGBB 格式'
  if (editor.roadIds.length > 200) return '片区道路数量不能超过 200 条'
  if (editor.accountIds.length > 50) return '绑定账号数量不能超过 50 个'
  return ''
}

async function saveEditor(): Promise<void> {
  if (!editing.value || saving.value) return
  if (splitMode.value) {
    ui.toast('请先完成或取消当前道路的分段截取')
    return
  }
  formError.value = validateEditor()
  if (formError.value) return
  saving.value = true
  const id = editor.id
  const payload = {
    name: editor.name.trim(),
    description: editor.description.trim(),
    color: editor.color.trim().toLowerCase(),
    roadIds: [...editor.roadIds],
    accountIds: [...editor.accountIds],
  }
  try {
    const saved =
      id === null ? await createAdminDistrict(payload) : await updateAdminDistrict(id, payload)
    ui.toast(id === null ? '片区已创建' : '片区已保存')
    selectedId.value = saved.id
    editing.value = false
    saving.value = false
    await loadDistricts()
  } catch (error) {
    formError.value = adminErrorText(error, '保存失败，请稍后重试')
    saving.value = false
  }
}

/* -------------------------------- 地图交互 -------------------------------- */

function selectDistrict(id: number): void {
  if (id <= 0) return
  if (editing.value) {
    if (id !== editor.id) ui.toast('请先保存或取消当前片区编辑')
    return
  }
  selectedId.value = id
  bindingAccountId.value = ''
}

function onRoadClick(id: string, point?: { x: number; y: number }): void {
  if (!editing.value) {
    const owners = roadMemberships.value.get(id) ?? []
    if (owners.length === 1) {
      selectDistrict(owners[0].id)
      ui.toast(`已选中片区「${owners[0].name}」`)
    } else if (owners.length > 1) {
      selectDistrict(owners[0].id)
      ui.toast(`道路「${roadNameMap.value.get(id) || id}」同时归属「${owners.map((item) => item.name).join('」「')}」`)
    } else {
      ui.toast(`道路「${roadNameMap.value.get(id) || id}」尚未划分片区`)
    }
    return
  }
  if (splitMode.value) {
    if (splitMode.value.roadId !== id) {
      ui.toast('请先完成或取消当前道路的分段截取')
      return
    }
    // 点击待分段道路：把断点直接移到点击位置（与拖动断点等效）
    if (point) moveSplitPoint(id, point)
    return
  }
  const index = editor.roadIds.indexOf(id)
  if (index >= 0) {
    editor.roadIds.splice(index, 1)
    return
  }
  // 已归属其它片区：进入分段截取模式（拖动断点选择一段划入，或整段共用）；
  // 交界处的道路允许同时归属多个片区，不会把原片区挤掉。
  const currentId = editor.id ?? -1
  const others = (roadMemberships.value.get(id) ?? []).filter((item) => item.id !== currentId)
  if (others.length > 0) {
    startSplit(id, others, point)
    return
  }
  editor.roadIds.push(id)
}

/* ------------------------------ 分段截取模式 ------------------------------ */

const SPLIT_BEFORE_COLOR = '#2563eb'
const SPLIT_AFTER_COLOR = '#f97316'
/** 分段后每一段的最短长度（米），避免断点拖到端点产生退化段 */
const SPLIT_MIN_PIECE_M = 1

interface SplitModeState {
  roadId: string
  roadName: string
  /** 当前归属的其它片区名称 */
  ownerNames: string[]
  /** 断点沿道路的长度比例（0~1，对应 map.roads 几何） */
  ratio: number
  /** 道路真实长度（米） */
  totalLengthM: number
}

const splitMode = ref<SplitModeState | null>(null)
const splitBusy = ref(false)

function roadLengthMeters(featureId: string): number {
  const feature = map.roads.find((item) => item.id === featureId)
  if (!feature || feature.geometry.kind !== 'polyline') return 0
  const geometry = feature.geometry as { points: [number, number][]; lengthM?: number }
  if (typeof geometry.lengthM === 'number' && geometry.lengthM > 0) return geometry.lengthM
  return polylineLength(geometry.points)
}

function clampSplitRatio(ratio: number, totalLengthM: number): number {
  const safeTotal = Math.max(totalLengthM, SPLIT_MIN_PIECE_M * 2)
  const minRatio = Math.min(0.45, SPLIT_MIN_PIECE_M / safeTotal)
  return Math.min(1 - minRatio, Math.max(minRatio, ratio))
}

function startSplit(
  id: string,
  owners: EffectiveDistrict[],
  point?: { x: number; y: number },
): void {
  if (!editing.value) return
  const roadName = roadNameMap.value.get(id) || id
  if (editor.id === null) {
    ui.toast('请先保存新建片区，再点击已归属其它片区的路段进行分段划入')
    return
  }
  const feature = map.roads.find((item) => item.id === id)
  if (!feature || feature.geometry.kind !== 'polyline' || feature.geometry.points.length < 2) {
    ui.toast(`未找到路段「${roadName}」的几何数据，无法分段`)
    return
  }
  const totalLengthM = roadLengthMeters(id)
  const rawRatio = point ? ratioAtPoint([point.x, point.y], feature.geometry.points) : 0.5
  splitMode.value = {
    roadId: id,
    roadName,
    ownerNames: owners.map((item) => item.name),
    ratio: clampSplitRatio(rawRatio, totalLengthM),
    totalLengthM,
  }
}

/** 地图上拖动断点（或点击道路）后更新断点位置 */
function onSplitMove(ratio: number): void {
  const mode = splitMode.value
  if (!mode) return
  mode.ratio = clampSplitRatio(ratio, mode.totalLengthM)
}

function moveSplitPoint(id: string, point: { x: number; y: number }): void {
  const mode = splitMode.value
  if (!mode) return
  const feature = map.roads.find((item) => item.id === id)
  if (!feature || feature.geometry.kind !== 'polyline' || feature.geometry.points.length < 2) return
  mode.ratio = clampSplitRatio(
    ratioAtPoint([point.x, point.y], feature.geometry.points),
    mode.totalLengthM,
  )
}

const splitBeforeLength = computed(() =>
  splitMode.value ? splitMode.value.totalLengthM * splitMode.value.ratio : 0,
)
const splitAfterLength = computed(() =>
  splitMode.value ? splitMode.value.totalLengthM * (1 - splitMode.value.ratio) : 0,
)

const splitRoadProp = computed(() => {
  const mode = splitMode.value
  if (!mode) return null
  return {
    featureId: mode.roadId,
    ratio: mode.ratio,
    beforeColor: SPLIT_BEFORE_COLOR,
    afterColor: SPLIT_AFTER_COLOR,
  }
})

function cancelSplit(): void {
  if (splitBusy.value) return
  splitMode.value = null
}

/** 整段共用：不打断道路，直接把整条道路同时加入当前片区（交界道路多片区共用） */
function shareWholeRoad(): void {
  const mode = splitMode.value
  if (!mode || !editing.value || splitBusy.value) return
  splitMode.value = null
  if (!editor.roadIds.includes(mode.roadId)) editor.roadIds.push(mode.roadId)
  ui.toast(`已加入当前片区，与「${mode.ownerNames.join('、')}」共用该道路（交界道路可同时归属多个片区）`)
}

async function chooseSplit(take: 'before' | 'after'): Promise<void> {
  const mode = splitMode.value
  if (!mode || splitBusy.value || !editing.value || editor.id === null) return
  const feature = map.roads.find((item) => item.id === mode.roadId)
  if (!feature || feature.geometry.kind !== 'polyline' || feature.geometry.points.length < 2) {
    ui.toast(`未找到路段「${mode.roadName}」的几何数据，无法分段`)
    return
  }
  const cut = pointAlong(feature.geometry.points, mode.ratio)
  const shift = map.viewShift
  splitBusy.value = true
  try {
    const result = await splitAdminDistrictRoad(editor.id, {
      featureId: mode.roadId,
      x: cut[0] - shift.x,
      y: cut[1] - shift.y,
      take,
    })
    editor.roadIds = editor.roadIds.filter((item) => item !== mode.roadId)
    if (!editor.roadIds.includes(result.split.takenFeatureId)) {
      editor.roadIds.push(result.split.takenFeatureId)
    }
    splitMode.value = null
    ui.toast(`「${result.split.name}」已在断点处打断为两段，其中一段划入当前片区（路名不变）`)
    await Promise.all([loadDistricts(), map.load(true)])
  } catch (error) {
    ui.toast(adminErrorText(error, '分段失败，请稍后重试'))
  } finally {
    splitBusy.value = false
  }
}

function formatSplitLength(length: number): string {
  return `${length.toFixed(1)} m`
}

/* ------------------------------ 账号绑定管理 ------------------------------ */

const bindingAccountId = ref('')
const bindingBusy = ref(false)

const bindableAccounts = computed(() => {
  const district = selectedDistrict.value
  if (!district || editing.value) return []
  return accountOptions.value.filter(
    (acc) => (acc.role === 'AREA_MANAGER' || acc.baseRole === 'AREA_MANAGER') && !district.accountIds.includes(acc.id),
  )
})

function replaceDistrict(updated: RoadDistrictVO): void {
  const index = districts.value.findIndex((item) => item.id === updated.id)
  if (index >= 0) districts.value.splice(index, 1, updated)
}

async function bindAccount(): Promise<void> {
  const district = selectedDistrict.value
  const accountId = Number(bindingAccountId.value)
  if (!district || !accountId || bindingBusy.value) return
  bindingBusy.value = true
  try {
    const updated = await addAdminDistrictAccount(district.id, accountId)
    replaceDistrict(updated)
    bindingAccountId.value = ''
    ui.toast('已绑定片区经理账号')
  } catch (error) {
    ui.toast(adminErrorText(error, '绑定账号失败，请稍后重试'))
  } finally {
    bindingBusy.value = false
  }
}

/* ------------------------------ 删除 / 解绑确认 ------------------------------ */

interface ConfirmState {
  title: string
  message: string
  confirmText: string
  danger?: boolean
  run: () => Promise<void>
}

const confirmState = ref<ConfirmState | null>(null)
const confirmBusy = ref(false)

function askDelete(district: RoadDistrictVO): void {
  if (editing.value) {
    ui.toast('请先保存或取消当前片区编辑')
    return
  }
  confirmState.value = {
    title: '删除道路片区',
    message: `删除「${district.name}」后不可恢复，片区内的 ${district.roadCount} 条道路归属与 ${district.accountCount} 个账号绑定会一并解除。确定删除吗？`,
    confirmText: '确认删除',
    danger: true,
    run: async () => {
      await deleteAdminDistrict(district.id)
      if (selectedId.value === district.id) selectedId.value = null
      ui.toast('片区已删除')
    },
  }
}

function askUnbind(account: DistrictAccountVO): void {
  const district = selectedDistrict.value
  if (!district || editing.value) return
  confirmState.value = {
    title: '解除账号绑定',
    message: `解除「${account.name}（${account.account}）」与片区「${district.name}」的绑定后，该账号在占道审批 / 占道申请列表中将看不到本片区道路上的单据（仍可通过其他绑定片区查看）。确定解除吗？`,
    confirmText: '确认解除',
    run: async () => {
      const updated = await removeAdminDistrictAccount(district.id, account.id)
      replaceDistrict(updated)
      ui.toast('已解除账号绑定')
    },
  }
}

async function runConfirm(): Promise<void> {
  const state = confirmState.value
  if (!state || confirmBusy.value) return
  confirmBusy.value = true
  try {
    await state.run()
  } catch (error) {
    ui.toast(adminErrorText(error, '操作失败，请稍后重试'))
  } finally {
    confirmBusy.value = false
    confirmState.value = null
    await loadDistricts()
  }
}

function closeConfirm(): void {
  if (confirmBusy.value) return
  confirmState.value = null
}
</script>

<template>
  <Teleport defer to="#admin-header-actions">
      <button
        type="button"
        class="admin-btn"
        :disabled="loading || saving || editing"
        @click="refreshAll"
      >
        <AppIcon name="refresh" :size="15" />
        刷新
      </button>
      <button
        type="button"
        class="admin-btn primary"
        :disabled="loading || saving || editing"
        @click="startCreate"
      >
        <AppIcon name="plus" :size="15" />
        新增片区
      </button>
    </Teleport>

    <div v-if="loadError" class="admin-error">
      <AppIcon name="warn" :size="16" />
      <span>{{ loadError }}</span>
      <button type="button" class="admin-btn sm" @click="loadDistricts">重试</button>
    </div>

    <div class="admin-district-layout">
      <!-- 左：片区列表 -->
      <section class="admin-card admin-district-list">
        <div class="admin-card-head">
          <div>
            <div class="admin-card-title">道路片区</div>
            <div class="admin-card-sub">
              共 {{ total }} 个片区 · 当前显示 {{ filteredDistricts.length }} 个
            </div>
          </div>
        </div>

        <div class="admin-district-filters">
          <label class="admin-search admin-district-search">
            <AppIcon name="search" :size="16" />
            <input v-model="keyword" type="search" placeholder="搜索片区名称 / 说明" />
          </label>
          <select v-model="accountFilter" class="admin-select" aria-label="按绑定账号筛选">
            <option value="">全部绑定账号</option>
            <option v-for="acc in accountFilterOptions" :key="acc.id" :value="String(acc.id)">
              {{ acc.name }}（{{ acc.account }}）
            </option>
          </select>
        </div>

        <div v-if="loading && districts.length === 0" class="admin-empty">正在加载道路片区…</div>
        <div v-else-if="filteredDistricts.length === 0" class="admin-empty">
          {{
            districts.length === 0
              ? '还没有道路片区，点击右上角「新增片区」在地图上划分。'
              : '没有符合筛选条件的片区'
          }}
        </div>
        <div v-else class="admin-district-items">
          <button
            v-for="district in filteredDistricts"
            :key="district.id"
            type="button"
            class="admin-district-item"
            :class="{ on: selectedId === district.id && !editing }"
            @click="selectDistrict(district.id)"
          >
            <span class="admin-district-dot" :style="{ background: district.color }"></span>
            <span class="admin-district-item-body">
              <span class="admin-district-item-top">
                <b>{{ district.name }}</b>
                <span class="admin-district-item-count">
                  {{ district.roadCount }} 段道路 · {{ district.accountCount }} 个账号
                </span>
              </span>
              <span class="admin-district-item-desc">{{ district.description || '暂无说明' }}</span>
              <span class="admin-district-item-accounts">
                <template v-if="district.accounts.length">
                  <span
                    v-for="acc in district.accounts"
                    :key="acc.id"
                    class="admin-tag"
                    :class="acc.enabled ? 'purple' : 'gray'"
                  >
                    {{ acc.name }}{{ acc.enabled ? '' : '（已停用）' }}
                  </span>
                </template>
                <span v-else class="admin-muted">未绑定账号</span>
              </span>
            </span>
          </button>
        </div>
      </section>

      <!-- 右：地图 + 编辑 / 详情 -->
      <div class="admin-district-main">
        <section class="admin-card">
          <div class="admin-card-head">
            <div>
              <div class="admin-card-title">
                {{
                  editing
                    ? editor.id === null
                      ? '地图划分 · 新建片区'
                      : `地图划分 · 编辑「${selectedDistrict?.name ?? ''}」`
                    : '地图划分'
                }}
              </div>
              <div class="admin-card-sub">
                {{
                  editing
                    ? '在地图上点击路段可将其加入 / 移出当前片区；点击已归属其它片区的路段进入分段截取模式：拖动断点选择截取位置后划入一段，或整段共用（交界道路可同时归属多个片区，路名不变）。'
                    : 'A/B/C/D 四个区域以不同颜色边界标识，路段按所属片区着色并标注字母；点击地图上的路段可定位到对应片区。地图更新后片区边界不变，跨片区道路会按边界自动打断为多段（名称不变），沿边界的道路可同时归属相邻片区。'
                }}
              </div>
            </div>
            <div v-if="editing" class="admin-row-actions">
              <button type="button" class="admin-btn sm" :disabled="saving" @click="cancelEdit">
                取消
              </button>
              <button
                type="button"
                class="admin-btn sm primary"
                :disabled="saving"
                @click="saveEditor"
              >
                {{ saving ? '保存中…' : '保存片区' }}
              </button>
            </div>
          </div>

          <div class="admin-district-map">
            <SiteMapView
              :road-colors="roadColors"
              :badges="roadBadges"
              :regions="regionOverlays"
              :split-road="splitRoadProp"
              :show-zoom="true"
              :show-reset="true"
              @road-click="onRoadClick"
              @split-move="onSplitMove"
            />
          </div>
          <div
            v-if="splitMode"
            class="admin-split-panel"
            @pointerdown.stop
            @pointerup.stop
            @click.stop
          >
              <div class="admin-split-head">
                <div class="admin-split-title">
                  <b>分段截取 · {{ splitMode.roadName }}</b>
                  <small>当前归属：{{ splitMode.ownerNames.join('、') }}</small>
                </div>
                <button
                  type="button"
                  class="admin-split-close"
                  aria-label="取消分段"
                  :disabled="splitBusy"
                  @click="cancelSplit"
                >
                  <AppIcon name="close" :size="14" />
                </button>
              </div>
              <p class="admin-split-tip">
                拖动地图上的圆点（或按住这条道路拖动）调整断点位置，再选择把哪一段划入当前片区；两段路名保持不变。
              </p>
              <div class="admin-split-lengths">
                <span class="admin-split-len">
                  <i :style="{ background: SPLIT_BEFORE_COLOR }"></i>
                  前半段 {{ formatSplitLength(splitBeforeLength) }}
                </span>
                <span class="admin-split-len">
                  <i :style="{ background: SPLIT_AFTER_COLOR }"></i>
                  后半段 {{ formatSplitLength(splitAfterLength) }}
                </span>
              </div>
              <div class="admin-split-actions">
                <button
                  type="button"
                  class="admin-btn sm"
                  :disabled="splitBusy"
                  @click="cancelSplit"
                >
                  取消
                </button>
                <button
                  type="button"
                  class="admin-btn sm"
                  :disabled="splitBusy"
                  @click="shareWholeRoad"
                >
                  整段共用当前片区
                </button>
                <button
                  type="button"
                  class="admin-btn sm primary"
                  :disabled="splitBusy"
                  @click="chooseSplit('before')"
                >
                  {{ splitBusy ? '处理中…' : '划入前半段' }}
                </button>
                <button
                  type="button"
                  class="admin-btn sm primary"
                  :disabled="splitBusy"
                  @click="chooseSplit('after')"
                >
                  {{ splitBusy ? '处理中…' : '划入后半段' }}
                </button>
              </div>
          </div>

          <div class="admin-district-legend">
            <button
              v-for="item in mapLegend"
              :key="item.id"
              type="button"
              class="admin-district-legend-item"
              :class="{ on: item.active }"
              @click="selectDistrict(item.id)"
            >
              <i :style="{ background: item.color }"></i>
              <span>{{ item.name }}</span>
              <small>{{ item.roadCount }} 段</small>
            </button>
            <span v-if="!mapLegend.length" class="admin-muted">暂无片区</span>
            <span class="admin-district-legend-hint">未着色的道路尚未划分片区；跨片区道路已按片区边界自动打断为多段，沿边界道路可同时归属多个片区（角标 A+B 表示共用）</span>
          </div>
        </section>

        <!-- 编辑表单 -->
        <section v-if="editing" class="admin-card">
          <div class="admin-card-head">
            <div>
              <div class="admin-card-title">
                {{ editor.id === null ? '新增道路片区' : '编辑道路片区' }}
              </div>
              <div class="admin-card-sub">
                名称唯一；跨片区道路按片区边界自动打断为多段，交界处的道路可同时归属多个片区；多个账号可绑定同一片区共享道路范围
              </div>
            </div>
          </div>

          <div class="admin-form-grid">
            <label class="admin-field">
              <span>片区名称</span>
              <input
                v-model="editor.name"
                class="admin-input"
                type="text"
                maxlength="64"
                placeholder="例如：东区动力站片区"
              />
            </label>
            <div class="admin-field">
              <span>片区颜色（用于地图道路着色）</span>
              <div class="admin-color-row">
                <input
                  v-model="editor.color"
                  class="admin-color-input"
                  type="color"
                  aria-label="选择片区颜色"
                />
                <div class="admin-color-presets">
                  <button
                    v-for="color in COLOR_PRESETS"
                    :key="color"
                    type="button"
                    class="admin-color-swatch"
                    :class="{ on: editor.color.toLowerCase() === color }"
                    :style="{ background: color }"
                    :aria-label="`使用颜色 ${color}`"
                    @click="pickColor(color)"
                  ></button>
                </div>
              </div>
            </div>
            <label class="admin-field full">
              <span>片区说明</span>
              <textarea
                v-model="editor.description"
                class="admin-textarea"
                rows="2"
                maxlength="255"
                placeholder="说明片区范围或管理要求（选填）"
              ></textarea>
            </label>
            <div class="admin-field full">
              <span>绑定片区经理账号（已选 {{ editor.accountIds.length }} 个）</span>
              <div v-if="editorAccountOptions.length" class="admin-district-checks">
                <label
                  v-for="acc in editorAccountOptions"
                  :key="acc.id"
                  class="admin-district-check"
                  :class="{ on: editor.accountIds.includes(acc.id) }"
                >
                  <input
                    type="checkbox"
                    :checked="editor.accountIds.includes(acc.id)"
                    @change="toggleEditorAccount(acc.id)"
                  />
                  <span>{{ acc.name }}</span>
                  <small>{{ acc.account }}{{ acc.enabled ? '' : ' · 已停用' }}</small>
                </label>
              </div>
              <p v-else class="admin-field-hint">
                暂无可绑定的片区经理账号，请先在「账号管理」中创建账号或将角色调整为片区经理。
              </p>
            </div>
            <div class="admin-field full">
              <span>路段范围（已选 {{ editor.roadIds.length }} 段，点击地图路段增减）</span>
              <div v-if="editorRoadChips.length" class="admin-district-road-chips">
                <span v-for="road in editorRoadChips" :key="road.id" class="admin-road-chip">
                  <i class="admin-road-chip-dot" :style="{ background: road.color }" aria-hidden="true"></i>
                  {{ road.name }}
                  <em
                    v-if="road.shared.length"
                    class="admin-road-chip-shared"
                    :title="`交界道路，同时归属 ${road.shared.map((letter) => `${letter}区`).join('、')}`"
                  >共用 {{ road.shared.join('+') }}</em>
                  <button
                    type="button"
                    aria-label="移出道路"
                    title="移出当前片区"
                    @click="removeEditorRoad(road.id)"
                  >
                    <AppIcon name="close" :size="12" />
                  </button>
                </span>
              </div>
              <p v-else class="admin-field-hint">
                尚未选择道路：请在上方地图点击道路加入当前片区；未选择道路时绑定账号在占道审批 / 占道申请列表中看不到任何单据。
              </p>
              <div v-if="editor.roadIds.length" class="admin-district-road-tools">
                <button type="button" class="admin-btn sm" :disabled="saving" @click="clearEditorRoads">
                  清空已选道路
                </button>
                <span class="admin-muted">点击已归属其它片区的路段可拖动断点截取一段划入，或整段共用（交界道路可同时归属多个片区）；点击已有路段可移出当前片区。</span>
              </div>
            </div>
          </div>

          <p v-if="formError" class="admin-form-error">{{ formError }}</p>
        </section>

        <!-- 片区详情与账号绑定 -->
        <section v-else-if="selectedDistrict" class="admin-card">
          <div class="admin-card-head">
            <div>
              <div class="admin-card-title admin-district-title">
                <span class="admin-district-dot" :style="{ background: selectedDistrict.color }"></span>
                <span>{{ selectedDistrict.name }}</span>
              </div>
              <div class="admin-card-sub">
                {{ selectedDistrict.description || '暂无说明' }} · 更新于
                {{ displayAdminTime(selectedDistrict.updatedAt) }}
              </div>
            </div>
            <div class="admin-row-actions">
              <button type="button" class="admin-btn sm" @click="startEdit(selectedDistrict)">
                <AppIcon name="edit" :size="14" />
                编辑片区
              </button>
              <button type="button" class="admin-btn sm danger" @click="askDelete(selectedDistrict)">
                <AppIcon name="trash" :size="14" />
                删除片区
              </button>
            </div>
          </div>

          <div class="admin-district-detail">
            <div class="admin-district-detail-block">
              <div class="admin-district-block-head">
                <span>路段范围</span>
                <span class="admin-count">
                  共 {{ selectedDistrict.roadCount }} 段<template v-if="selectedSharedCount"> · {{ selectedSharedCount }} 段与其他片区共用</template>
                </span>
              </div>
              <div v-if="selectedDistrict.roads.length" class="admin-district-road-chips">
                <span
                  v-for="road in selectedDistrict.roads"
                  :key="road.featureId"
                  class="admin-road-chip"
                  :title="`${road.name || road.featureId}（${road.featureId}）`"
                >
                  <i class="admin-road-chip-dot" :style="{ background: selectedDistrict.color }" aria-hidden="true"></i>
                  {{ road.name || road.featureId }}
                  <small>{{ road.featureId }}</small>
                  <em
                    v-if="otherDistrictLetters(road.featureId).length"
                    class="admin-road-chip-shared"
                    :title="`交界道路，同时归属 ${otherDistrictLetters(road.featureId).map((letter) => `${letter}区`).join('、')}`"
                  >共用 {{ otherDistrictLetters(road.featureId).join('+') }}</em>
                </span>
              </div>
              <div v-else class="admin-empty admin-district-empty">
                尚未划分道路，点击「编辑片区」在上方地图选择道路。
              </div>
            </div>

            <div class="admin-district-detail-block">
              <div class="admin-district-block-head">
                <span>绑定账号</span>
                <span class="admin-count">共 {{ selectedDistrict.accountCount }} 个</span>
              </div>
              <div v-if="selectedDistrict.accounts.length" class="admin-district-bindings">
                <div
                  v-for="account in selectedDistrict.accounts"
                  :key="account.id"
                  class="admin-binding-row"
                >
                  <div class="admin-binding-meta">
                    <b>{{ account.name }}</b>
                    <small>{{ account.account }} · {{ account.roleLabel }}</small>
                    <span class="admin-tag" :class="account.enabled ? 'purple' : 'gray'">
                      {{ account.enabled ? '已启用' : '已停用' }}
                    </span>
                  </div>
                  <button
                    type="button"
                    class="admin-btn sm danger"
                    :disabled="bindingBusy"
                    @click="askUnbind(account)"
                  >
                    解除绑定
                  </button>
                </div>
              </div>
              <div v-else class="admin-empty admin-district-empty">
                尚未绑定片区经理账号；绑定后该账号的占道审批 / 占道申请列表只展示本片区道路上的单据。
              </div>

              <div class="admin-district-bind-bar">
                <select
                  v-model="bindingAccountId"
                  class="admin-select"
                  :disabled="bindingBusy || bindableAccounts.length === 0"
                  aria-label="选择要绑定的片区经理账号"
                >
                  <option value="">
                    {{ bindableAccounts.length ? '选择片区经理账号' : '没有可绑定的片区经理账号' }}
                  </option>
                  <option v-for="acc in bindableAccounts" :key="acc.id" :value="String(acc.id)">
                    {{ acc.name }}（{{ acc.account }}）{{ acc.enabled ? '' : ' · 已停用' }}
                  </option>
                </select>
                <button
                  type="button"
                  class="admin-btn sm primary-ghost"
                  :disabled="bindingBusy || !bindingAccountId"
                  @click="bindAccount"
                >
                  <AppIcon name="plus" :size="14" />
                  绑定账号
                </button>
              </div>
            </div>
          </div>
        </section>

        <section v-else class="admin-card">
          <div class="admin-empty">
            选择左侧片区查看道路范围与绑定账号，或点击右上角「新增片区」开始划分。
          </div>
        </section>
      </div>
    </div>

    <AdminConfirmDialog
      :open="confirmState !== null"
      :title="confirmState?.title ?? ''"
      :message="confirmState?.message ?? ''"
      :confirm-text="confirmState?.confirmText ?? '确认'"
      :danger="confirmState?.danger ?? false"
      :busy="confirmBusy"
      @confirm="runConfirm"
      @close="closeConfirm"
    />
</template>
