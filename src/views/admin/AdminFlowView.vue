<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useUiStore } from '@/stores/ui'
import {
  createProcessNode,
  deleteProcessNode,
  fetchAdminRoles,
  fetchProcessNodes,
  reorderProcessNodes,
  setProcessNodeStatus,
  updateProcessNode,
} from '@/api/admin'
import { ApiError } from '@/api/http'
import type { ProcessNodeVO } from '@/api/vo'
import type { AppStatus } from '@/types'
import { adminErrorText, displayAdminTime } from '@/utils/adminFormat'
import AdminModal from '@/components/admin/AdminModal.vue'
import AdminConfirmDialog from '@/components/admin/AdminConfirmDialog.vue'
import AppIcon from '@/components/ui/AppIcon.vue'

const ui = useUiStore()

type NodeType = 'APPROVAL' | 'SUBMIT'
type DropPlacement = 'before' | 'after'

type RoleOption = { value: string; label: string; hint: string }

const DEFAULT_ROLE_OPTIONS: RoleOption[] = [
  { value: 'LABOR', label: '劳务分包', hint: '负责提交占道申请并补充占道资料' },
  { value: 'AREA_MANAGER', label: '片区经理', hint: '负责审核绑定片区道路内的占道申请' },
  { value: 'MANAGER', label: '场保部管理员', hint: '负责终审与流程节点配置维护' },
]

const BUILTIN_ROLE_HINTS: Record<string, string> = {
  LABOR: '负责提交占道申请并补充占道资料',
  AREA_MANAGER: '负责审核绑定片区道路内的占道申请',
  MANAGER: '负责终审与流程节点配置维护',
}

// 处理角色下拉：启动时加载全部角色（含管理台新增的自定义角色），失败时回退内置三项
const roleOptions = ref<RoleOption[]>([...DEFAULT_ROLE_OPTIONS])

async function loadRoleOptions(): Promise<void> {
  try {
    const list = await fetchAdminRoles()
    if (!list.length) return
    roleOptions.value = list.map((role) => ({
      value: role.code,
      label: role.name,
      hint: role.builtin
        ? BUILTIN_ROLE_HINTS[role.code] || role.description || '内置角色'
        : `以${role.baseRoleLabel}身份运行${role.description ? ' · ' + role.description : ''}`,
    }))
  } catch {
    /* 保留内置角色兜底，不阻塞流程节点加载 */
  }
}

const NODE_TYPE_OPTIONS: { value: NodeType; label: string; hint: string }[] = [
  { value: 'APPROVAL', label: '审批节点', hint: '由处理角色人工审核，可推进后续审批流转' },
  { value: 'SUBMIT', label: '提交节点', hint: '由处理角色提交或补充申请资料，作为流程起始环节' },
]

const STATUS_LABELS: Record<AppStatus, string> = {
  DRAFT: '草稿',
  PENDING: '待审批',
  SITE_PENDING: '预审批',
  APPROVED: '已审批',
  REJECTED: '已驳回',
}

// 状态推进次序：草稿 → 待审批 → 预审批 → 已审批（已驳回为终态）
const STATUS_RANK: Record<AppStatus, number> = {
  DRAFT: 0,
  PENDING: 1,
  SITE_PENDING: 2,
  APPROVED: 3,
  REJECTED: -1,
}

const SUBMIT_BEFORE_STATUSES: AppStatus[] = ['DRAFT']
const APPROVAL_BEFORE_STATUSES: AppStatus[] = ['PENDING', 'SITE_PENDING']
const APPROVE_STATUSES: AppStatus[] = ['PENDING', 'SITE_PENDING', 'APPROVED']
const REJECT_STATUSES: AppStatus[] = ['REJECTED', 'DRAFT']

function isSubmitLike(nodeType: string): boolean {
  return nodeType === 'SUBMIT' || nodeType === 'NOTIFY'
}

function beforeStatusOptions(nodeType: string): AppStatus[] {
  return isSubmitLike(nodeType) ? SUBMIT_BEFORE_STATUSES : APPROVAL_BEFORE_STATUSES
}

function approveStatusOptions(before: string): AppStatus[] {
  const base = STATUS_RANK[before as AppStatus] ?? -1
  return APPROVE_STATUSES.filter((code) => STATUS_RANK[code] > base)
}

function defaultStatusesFor(nodeType: string): [AppStatus, AppStatus, AppStatus] {
  if (isSubmitLike(nodeType)) return ['DRAFT', 'PENDING', 'REJECTED']
  return ['PENDING', 'SITE_PENDING', 'REJECTED']
}

function beforeEachWord(nodeType: string): string {
  return isSubmitLike(nodeType) ? '提交前状态' : '审批前状态'
}

function approveAfterWord(nodeType: string): string {
  return isSubmitLike(nodeType) ? '提交后状态' : '审批通过后状态'
}

function beforeShortWord(nodeType: string): string {
  return isSubmitLike(nodeType) ? '提交前' : '审批前'
}

function approveShortWord(nodeType: string): string {
  return isSubmitLike(nodeType) ? '提交后' : '审批通过'
}

function statusText(code: string, label?: string): string {
  if (label) return label
  return STATUS_LABELS[code as AppStatus] || code || '未配置'
}

function nextValidApprove(before: string): AppStatus {
  const base = STATUS_RANK[before as AppStatus] ?? -1
  return APPROVE_STATUSES.find((code) => STATUS_RANK[code] > base) ?? 'SITE_PENDING'
}

function nodeIcon(node: ProcessNodeVO): string {
  if (node.nodeType === 'SUBMIT' || node.nodeType === 'NOTIFY') return 'doc'
  return 'shield'
}

function nodeTypeClass(nodeType: string): string {
  if (nodeType === 'SUBMIT' || nodeType === 'NOTIFY') return 'submit'
  return 'approval'
}

function nodeTypeTag(node: ProcessNodeVO): string {
  if (node.nodeType === 'SUBMIT' || node.nodeType === 'NOTIFY') return 'green'
  return 'purple'
}

/* -------------------------------- 列表与选中 -------------------------------- */

const nodes = ref<ProcessNodeVO[]>([])
const loading = ref(false)
const loadError = ref('')
const moving = ref(false)
const rowBusyId = ref<number | null>(null)
const selectedId = ref<number | null>(null)
const flashId = ref<number | null>(null)
let flashTimer: number | null = null

const enabledCount = computed(() => nodes.value.filter((node) => node.enabled).length)
const disabledCount = computed(() => nodes.value.length - enabledCount.value)
const selectedIndex = computed(() => nodes.value.findIndex((node) => node.id === selectedId.value))
const selectedNode = computed<ProcessNodeVO | null>(() =>
  selectedIndex.value >= 0 ? nodes.value[selectedIndex.value] : null,
)
const selectedRoleHint = computed(() => {
  const node = selectedNode.value
  if (!node) return ''
  return roleOptions.value.find((role) => role.value === node.roleCode)?.hint ?? ''
})

/* ------------------------------ 搜索与筛选 ------------------------------ */

type FlowFilter = 'all' | 'enabled' | 'disabled' | 'builtin' | 'extension'

const searchQuery = ref('')
const filterMode = ref<FlowFilter>('all')
const rulesOpen = ref(false)

const filterOptions: { value: FlowFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'enabled', label: '启用' },
  { value: 'disabled', label: '停用' },
  { value: 'builtin', label: '内置' },
  { value: 'extension', label: '扩展' },
]

const filterCounts = computed<Record<FlowFilter, number>>(() => ({
  all: nodes.value.length,
  enabled: enabledCount.value,
  disabled: disabledCount.value,
  builtin: nodes.value.filter((node) => node.builtin).length,
  extension: nodes.value.filter((node) => !node.builtin).length,
}))

const hasActiveFilter = computed(
  () => filterMode.value !== 'all' || searchQuery.value.trim().length > 0,
)

const visibleNodes = computed<ProcessNodeVO[]>(() => {
  const keyword = searchQuery.value.trim().toLowerCase()
  return nodes.value.filter((node) => {
    if (filterMode.value === 'enabled' && !node.enabled) return false
    if (filterMode.value === 'disabled' && node.enabled) return false
    if (filterMode.value === 'builtin' && !node.builtin) return false
    if (filterMode.value === 'extension' && node.builtin) return false
    if (!keyword) return true
    return [node.name, node.roleLabel, node.nodeTypeLabel, node.description, node.nodeKey].some(
      (text) => (text || '').toLowerCase().includes(keyword),
    )
  })
})

/** 节点在完整流程中的索引：筛选状态下仍按真实流程顺序计算步骤号与移动目标 */
function nodeIndex(node: ProcessNodeVO): number {
  return nodes.value.findIndex((item) => item.id === node.id)
}

function clearFilters(): void {
  searchQuery.value = ''
  filterMode.value = 'all'
}

function selectAdjacent(step: -1 | 1): void {
  const next = selectedIndex.value + step
  if (next < 0 || next >= nodes.value.length) return
  selectedId.value = nodes.value[next].id
}

async function load(options: { silent?: boolean } = {}): Promise<void> {
  if (!options.silent) loading.value = true
  loadError.value = ''
  try {
    nodes.value = await fetchProcessNodes()
    syncSelection()
  } catch (error) {
    loadError.value = adminErrorText(error, '流程节点加载失败')
  } finally {
    loading.value = false
  }
}

function syncSelection(): void {
  if (nodes.value.length === 0) {
    selectedId.value = null
    return
  }
  if (selectedId.value === null || !nodes.value.some((node) => node.id === selectedId.value)) {
    selectedId.value = nodes.value[0].id
  }
}

function selectNode(node: ProcessNodeVO): void {
  selectedId.value = node.id
}

function replaceNode(updated: ProcessNodeVO): void {
  const index = nodes.value.findIndex((node) => node.id === updated.id)
  if (index >= 0) nodes.value[index] = updated
}

function flashNode(id: number | null): void {
  if (id === null) return
  if (flashTimer !== null) window.clearTimeout(flashTimer)
  flashId.value = id
  flashTimer = window.setTimeout(() => {
    flashId.value = null
    flashTimer = null
  }, 1400)
}

/* -------------------------------- 排序与拖拽 -------------------------------- */

function builtinSignature(list: ProcessNodeVO[]): string {
  return list
    .filter((node) => node.builtin)
    .map((node) => node.id)
    .join(',')
}

function isSameOrder(a: ProcessNodeVO[], b: ProcessNodeVO[]): boolean {
  return a.length === b.length && a.every((node, index) => node.id === b[index]?.id)
}

function moveNodeInList(
  list: ProcessNodeVO[],
  sourceId: number,
  targetId: number,
  placement: DropPlacement,
): ProcessNodeVO[] {
  const source = list.find((node) => node.id === sourceId)
  if (!source) return list.slice()
  const rest = list.filter((node) => node.id !== sourceId)
  const targetIndex = rest.findIndex((node) => node.id === targetId)
  if (targetIndex < 0) return list.slice()
  const insertAt = placement === 'before' ? targetIndex : targetIndex + 1
  return [...rest.slice(0, insertAt), source, ...rest.slice(insertAt)]
}

/** 计算放置结果；next 为 null 且 reason 为空表示位置没有变化（原地放下） */
function planDrop(
  sourceId: number,
  targetId: number,
  placement: DropPlacement,
): { next: ProcessNodeVO[] | null; reason: string } {
  if (sourceId === targetId) return { next: null, reason: '' }
  const next = moveNodeInList(nodes.value, sourceId, targetId, placement)
  if (isSameOrder(nodes.value, next)) return { next: null, reason: '' }
  if (builtinSignature(next) !== builtinSignature(nodes.value)) {
    return { next: null, reason: '系统内置审批节点的先后顺序不可调整' }
  }
  return { next, reason: '' }
}

/**
 * 能否向指定方向移动一位。
 * 内置节点之间不能互换（相对顺序固定为 提交 → 片区经理审批 → 场保部审批），
 * 扩展节点可以和相邻节点互换，包括跨过内置节点；最终由后端再校验一次。
 */
function canMove(index: number, direction: -1 | 1): boolean {
  const target = index + direction
  if (hasActiveFilter.value) return false
  if (target < 0 || target >= nodes.value.length) return false
  if (moving.value || rowBusyId.value !== null) return false
  const current = nodes.value[index]
  const neighbor = nodes.value[target]
  if (!current || !neighbor) return false
  return !(current.builtin && neighbor.builtin)
}

function moveTitle(index: number, direction: -1 | 1): string {
  const target = index + direction
  if (moving.value) return '正在保存顺序，请稍候'
  if (hasActiveFilter.value) return '筛选状态下不可调整顺序，请先清空筛选'
  if (target < 0) return '已在流程最前面'
  if (target >= nodes.value.length) return '已在流程最后面'
  const current = nodes.value[index]
  const neighbor = nodes.value[target]
  if (!current || !neighbor) return ''
  if (current.builtin && neighbor.builtin) return '系统内置审批节点之间的先后顺序固定'
  if (rowBusyId.value !== null) return '有节点状态正在保存，请稍候'
  return direction === -1 ? '上移一位' : '下移一位'
}

async function applyOrder(
  ordered: ProcessNodeVO[],
  options: { successMessage: string; selectId?: number },
): Promise<void> {
  if (moving.value) return
  const previous = nodes.value.slice()
  nodes.value = ordered
  moving.value = true
  try {
    const saved = await reorderProcessNodes(ordered.map((node) => node.id))
    nodes.value = saved
    syncSelection()
    if (options.selectId !== undefined) {
      selectedId.value = options.selectId
      flashNode(options.selectId)
    }
    ui.toast(options.successMessage)
  } catch (error) {
    nodes.value = previous
    ui.toast(adminErrorText(error, '顺序调整失败'))
    await load({ silent: true })
  } finally {
    moving.value = false
  }
}

async function moveNodeByStep(index: number, direction: -1 | 1): Promise<void> {
  if (hasActiveFilter.value) {
    ui.toast('筛选状态下不可调整顺序，请先清空筛选')
    return
  }
  if (!canMove(index, direction)) {
    const current = nodes.value[index]
    const neighbor = nodes.value[index + direction]
    if (current?.builtin && neighbor?.builtin) {
      ui.toast('系统内置审批节点的先后顺序不可调整')
    }
    return
  }
  const target = index + direction
  const ordered = nodes.value.slice()
  const moved = nodes.value[index]
  ordered[index] = nodes.value[target]
  ordered[target] = moved
  await applyOrder(ordered, {
    successMessage: `「${moved.name}」已${direction === -1 ? '上移一位' : '下移一位'}`,
    selectId: moved.id,
  })
}

/* 拖拽反馈状态 */

const dragId = ref<number | null>(null)
const dragOverId = ref<number | null>(null)
const dropPlacement = ref<DropPlacement | null>(null)
const dropInvalid = ref(false)
const dropReason = ref('')

const dragBanner = computed(() => {
  if (dragId.value === null) return ''
  const dragged = nodes.value.find((node) => node.id === dragId.value)
  if (!dragged) return ''
  if (dropInvalid.value) {
    return dropReason.value || `当前位置不可放置「${dragged.name}」`
  }
  const target = nodes.value.find((node) => node.id === dragOverId.value)
  if (target && dropPlacement.value) {
    return `松开后将把「${dragged.name}」移动到「${target.name}」${
      dropPlacement.value === 'before' ? '之前' : '之后'
    }`
  }
  return `正在拖动「${dragged.name}」，拖到目标节点上方或下方松开即可调整顺序`
})

function resetDrag(): void {
  dragId.value = null
  dragOverId.value = null
  dropPlacement.value = null
  dropInvalid.value = false
  dropReason.value = ''
}

function onDragStart(event: DragEvent, node: ProcessNodeVO): void {
  if (hasActiveFilter.value || moving.value || rowBusyId.value !== null) {
    event.preventDefault()
    return
  }
  dragId.value = node.id
  dragOverId.value = null
  dropPlacement.value = null
  dropInvalid.value = false
  dropReason.value = ''
  selectedId.value = node.id
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(node.id))
    const handle = event.currentTarget as HTMLElement | null
    const item = handle?.closest('.flow-item') as HTMLElement | null
    if (item && typeof event.dataTransfer.setDragImage === 'function') {
      event.dataTransfer.setDragImage(item, 26, 28)
    }
  }
}

function onDragOver(event: DragEvent, node: ProcessNodeVO): void {
  if (dragId.value === null) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  if (dragId.value === node.id) {
    dragOverId.value = null
    dropPlacement.value = null
    dropInvalid.value = false
    dropReason.value = ''
    return
  }
  const item = event.currentTarget as HTMLElement | null
  if (!item) return
  const rect = item.getBoundingClientRect()
  const placement: DropPlacement = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
  const check = planDrop(dragId.value, node.id, placement)
  if (!check.next && !check.reason) {
    dragOverId.value = null
    dropPlacement.value = null
    dropInvalid.value = false
    dropReason.value = ''
    return
  }
  dragOverId.value = node.id
  dropPlacement.value = placement
  dropInvalid.value = Boolean(check.reason)
  dropReason.value = check.reason
}

function onDrop(event: DragEvent, node: ProcessNodeVO): void {
  if (dragId.value === null) return
  event.preventDefault()
  const sourceId = dragId.value
  const placement = dropPlacement.value
  const overId = node.id
  if (sourceId === overId || placement === null) {
    resetDrag()
    return
  }
  const check = planDrop(sourceId, overId, placement)
  const source = nodes.value.find((item) => item.id === sourceId)
  const target = nodes.value.find((item) => item.id === overId)
  resetDrag()
  if (check.reason) {
    ui.toast(check.reason)
    return
  }
  if (!check.next || !source || !target) return
  void applyOrder(check.next, {
    successMessage: `「${source.name}」已移动到「${target.name}」${
      placement === 'before' ? '之前' : '之后'
    }`,
    selectId: source.id,
  })
}

function onListDragLeave(event: DragEvent): void {
  const list = event.currentTarget as HTMLElement | null
  const related = event.relatedTarget as Node | null
  if (list && related && related !== list && list.contains(related)) return
  dragOverId.value = null
  dropPlacement.value = null
  dropInvalid.value = false
  dropReason.value = ''
}

/* -------------------------------- 启停 -------------------------------- */

async function toggleNode(node: ProcessNodeVO): Promise<void> {
  if (node.builtin) {
    ui.toast('系统内置节点为审批流程必经环节，不可停用')
    return
  }
  if (rowBusyId.value !== null || moving.value) return
  rowBusyId.value = node.id
  try {
    const updated = await setProcessNodeStatus(node.id, !node.enabled)
    replaceNode(updated)
    flashNode(updated.id)
    ui.toast(updated.enabled ? `节点「${updated.name}」已启用` : `节点「${updated.name}」已停用`)
  } catch (error) {
    ui.toast(adminErrorText(error, '操作失败'))
    await load({ silent: true })
  } finally {
    rowBusyId.value = null
  }
}

/* ------------------------------ 新增 / 编辑 ------------------------------ */

const formOpen = ref(false)
const editing = ref<ProcessNodeVO | null>(null)
const saving = ref(false)
const formError = ref('')
const isEdit = computed(() => editing.value !== null)
const builtinEditing = computed(() => Boolean(editing.value?.builtin))
const formTitle = computed(() => {
  if (!isEdit.value) return '新增流程节点'
  return builtinEditing.value ? '编辑内置流程节点' : '编辑流程节点'
})

const nameInput = ref<HTMLInputElement | null>(null)
const descInput = ref<HTMLTextAreaElement | null>(null)
const roleSelect = ref<HTMLSelectElement | null>(null)

const form = reactive({
  name: '',
  nodeType: 'APPROVAL' as NodeType,
  roleCode: 'MANAGER',
  description: '',
  enabled: true,
  insertPos: 'end',
  beforeStatus: 'PENDING' as AppStatus,
  approveStatus: 'SITE_PENDING' as AppStatus,
  rejectStatus: 'REJECTED' as AppStatus,
})

const formErrors = reactive({
  name: '',
  nodeType: '',
  roleCode: '',
  description: '',
  beforeStatus: '',
  approveStatus: '',
  rejectStatus: '',
})

const beforeSelect = ref<HTMLSelectElement | null>(null)
const approveSelect = ref<HTMLSelectElement | null>(null)
const rejectSelect = ref<HTMLSelectElement | null>(null)

const formBeforeOptions = computed(() => beforeStatusOptions(form.nodeType))
const formApproveOptions = computed(() => approveStatusOptions(form.beforeStatus))

const formStatusPreview = computed(() => {
  const before = statusText(form.beforeStatus)
  const approve = statusText(form.approveStatus)
  const reject = statusText(form.rejectStatus)
  return `${before} → ${approve}（${isSubmitLike(form.nodeType) ? '提交后' : '通过后'}） · ${before} → ${reject}（驳回后）`
})

const formRoleHint = computed(
  () => roleOptions.value.find((role) => role.value === form.roleCode)?.hint ?? '',
)

function clearFormErrors(): void {
  formErrors.name = ''
  formErrors.nodeType = ''
  formErrors.roleCode = ''
  formErrors.description = ''
  formErrors.beforeStatus = ''
  formErrors.approveStatus = ''
  formErrors.rejectStatus = ''
  formError.value = ''
}

watch([() => form.name, () => form.description], () => {
  if (formErrors.name) formErrors.name = ''
  if (formErrors.description) formErrors.description = ''
  if (formError.value) formError.value = ''
})

watch(
  () => form.beforeStatus,
  (value) => {
    if (formErrors.beforeStatus) formErrors.beforeStatus = ''
    if (formErrors.approveStatus) formErrors.approveStatus = ''
    if (formError.value) formError.value = ''
    const validApprove =
      APPROVE_STATUSES.includes(form.approveStatus) &&
      STATUS_RANK[form.approveStatus] > STATUS_RANK[value as AppStatus]
    if (!validApprove) form.approveStatus = nextValidApprove(value)
  },
)

watch([() => form.approveStatus, () => form.rejectStatus], () => {
  if (formErrors.approveStatus) formErrors.approveStatus = ''
  if (formErrors.rejectStatus) formErrors.rejectStatus = ''
  if (formError.value) formError.value = ''
})

function setFormNodeType(value: NodeType): void {
  if (form.nodeType === value) return
  form.nodeType = value
  const [defaultBefore, defaultApprove, defaultReject] = defaultStatusesFor(value)
  if (!beforeStatusOptions(value).includes(form.beforeStatus as AppStatus)) {
    form.beforeStatus = defaultBefore
    form.approveStatus = defaultApprove
  }
  const validApprove =
    APPROVE_STATUSES.includes(form.approveStatus) &&
    STATUS_RANK[form.approveStatus] > STATUS_RANK[form.beforeStatus as AppStatus]
  if (!validApprove) form.approveStatus = nextValidApprove(form.beforeStatus)
  if (!REJECT_STATUSES.includes(form.rejectStatus as AppStatus)) {
    form.rejectStatus = defaultReject
  }
  formErrors.nodeType = ''
  formErrors.beforeStatus = ''
  formErrors.approveStatus = ''
  formErrors.rejectStatus = ''
  if (formError.value) formError.value = ''
}

function focusFirstInvalid(): void {
  void nextTick(() => {
    if (formErrors.name) nameInput.value?.focus()
    else if (formErrors.beforeStatus) beforeSelect.value?.focus()
    else if (formErrors.approveStatus) approveSelect.value?.focus()
    else if (formErrors.rejectStatus) rejectSelect.value?.focus()
    else if (formErrors.description) descInput.value?.focus()
    else if (formErrors.roleCode) roleSelect.value?.focus()
  })
}

function resolveInsertPos(value: string): string {
  if (value === 'end' || value === 'start') return value
  if (value.startsWith('after:')) {
    const id = Number(value.slice('after:'.length))
    if (nodes.value.some((node) => node.id === id)) return value
  }
  return 'end'
}

function openCreate(insertPos = 'end'): void {
  editing.value = null
  clearFormErrors()
  form.name = ''
  form.nodeType = 'APPROVAL'
  form.roleCode = 'MANAGER'
  form.description = ''
  form.enabled = true
  form.insertPos = resolveInsertPos(insertPos)
  const [defaultBefore, defaultApprove, defaultReject] = defaultStatusesFor(form.nodeType)
  form.beforeStatus = defaultBefore
  form.approveStatus = defaultApprove
  form.rejectStatus = defaultReject
  formOpen.value = true
  void nextTick(() => nameInput.value?.focus())
}

function openEdit(node: ProcessNodeVO): void {
  editing.value = node
  selectedId.value = node.id
  clearFormErrors()
  form.name = node.name
  form.nodeType = node.nodeType === 'APPROVAL' ? 'APPROVAL' : 'SUBMIT'
  form.roleCode = node.roleCode
  form.description = node.description
  form.enabled = node.enabled
  form.insertPos = 'end'
  const [defaultBefore, , defaultReject] = defaultStatusesFor(node.nodeType)
  const savedBefore = node.beforeStatus as AppStatus
  form.beforeStatus = beforeStatusOptions(node.nodeType).includes(savedBefore)
    ? savedBefore
    : defaultBefore
  const savedApprove = node.approveStatus as AppStatus
  form.approveStatus =
    APPROVE_STATUSES.includes(savedApprove) &&
    STATUS_RANK[savedApprove] > STATUS_RANK[form.beforeStatus]
      ? savedApprove
      : nextValidApprove(form.beforeStatus)
  const savedReject = node.rejectStatus as AppStatus
  form.rejectStatus = REJECT_STATUSES.includes(savedReject) ? savedReject : defaultReject
  formOpen.value = true
  void nextTick(() => nameInput.value?.focus())
}

function closeForm(): void {
  if (saving.value) return
  formOpen.value = false
}

function validateStatusConfig(): void {
  formErrors.beforeStatus = ''
  formErrors.approveStatus = ''
  formErrors.rejectStatus = ''
  const nodeType = form.nodeType
  const beforeWord = beforeEachWord(nodeType)
  const approveWord = approveAfterWord(nodeType)

  if (!form.beforeStatus) {
    formErrors.beforeStatus = `请选择${beforeWord}`
  } else if (!beforeStatusOptions(nodeType).includes(form.beforeStatus)) {
    formErrors.beforeStatus = isSubmitLike(nodeType)
      ? '提交节点的提交前状态必须为草稿'
      : '审批前状态只能是待审批或预审批'
  }
  if (!form.approveStatus) {
    formErrors.approveStatus = `请选择${approveWord}`
  } else if (!APPROVE_STATUSES.includes(form.approveStatus)) {
    formErrors.approveStatus = `${approveWord}只能是待审批、预审批或已审批`
  } else if (
    !formErrors.beforeStatus &&
    STATUS_RANK[form.approveStatus] <= STATUS_RANK[form.beforeStatus]
  ) {
    formErrors.approveStatus = `${approveWord}应晚于${beforeWord}`
  }
  if (!form.rejectStatus) {
    formErrors.rejectStatus = '请选择驳回后状态'
  } else if (!REJECT_STATUSES.includes(form.rejectStatus)) {
    formErrors.rejectStatus = '驳回后状态只能是已驳回或草稿'
  }
}

function validateForm(): boolean {
  formErrors.name = ''
  formErrors.nodeType = ''
  formErrors.roleCode = ''
  formErrors.description = ''
  const name = form.name.trim()
  if (!name) {
    formErrors.name = '请填写节点名称'
  } else if (name.length > 64) {
    formErrors.name = '节点名称不能超过 64 字'
  } else if (
    nodes.value.some(
      (node) => node.id !== editing.value?.id && node.name.trim().toLowerCase() === name.toLowerCase(),
    )
  ) {
    formErrors.name = '已存在同名流程节点，请更换名称'
  }
  if (form.description.trim().length > 255) {
    formErrors.description = '节点说明不能超过 255 字'
  }
  if (!builtinEditing.value && !form.roleCode) {
    formErrors.roleCode = '请选择处理角色'
  }
  validateStatusConfig()
  return (
    !formErrors.name &&
    !formErrors.nodeType &&
    !formErrors.roleCode &&
    !formErrors.description &&
    !formErrors.beforeStatus &&
    !formErrors.approveStatus &&
    !formErrors.rejectStatus
  )
}

function applyServerFieldErrors(error: unknown): string {
  if (error instanceof ApiError && Array.isArray(error.data)) {
    let unhandled = ''
    for (const raw of error.data as { field?: string; message?: string }[]) {
      const message = raw?.message?.trim()
      if (!message) continue
      if (raw.field === 'name') formErrors.name = message
      else if (raw.field === 'description') formErrors.description = message
      else if (raw.field === 'roleCode') formErrors.roleCode = message
      else if (raw.field === 'nodeType') formErrors.nodeType = message
      else if (raw.field === 'beforeStatus') formErrors.beforeStatus = message
      else if (raw.field === 'approveStatus') formErrors.approveStatus = message
      else if (raw.field === 'rejectStatus') formErrors.rejectStatus = message
      else if (!unhandled) unhandled = message
    }
    if (unhandled) return unhandled
    if (
      formErrors.name ||
      formErrors.description ||
      formErrors.roleCode ||
      formErrors.nodeType ||
      formErrors.beforeStatus ||
      formErrors.approveStatus ||
      formErrors.rejectStatus
    ) {
      focusFirstInvalid()
      return ''
    }
    return adminErrorText(error, '保存失败，请稍后重试')
  }
  return adminErrorText(error, '保存失败，请稍后重试')
}

async function placeCreatedNode(created: ProcessNodeVO): Promise<void> {
  const appended = [...nodes.value, created]
  let desired: ProcessNodeVO[] | null = null
  if (form.insertPos === 'start') {
    desired = [created, ...nodes.value]
  } else if (form.insertPos.startsWith('after:')) {
    const targetId = Number(form.insertPos.slice('after:'.length))
    const targetIndex = nodes.value.findIndex((node) => node.id === targetId)
    if (targetIndex >= 0) {
      desired = [
        ...nodes.value.slice(0, targetIndex + 1),
        created,
        ...nodes.value.slice(targetIndex + 1),
      ]
    }
  }

  let finalList = appended
  let orderAdjusted = false
  let orderFailed = false
  const desiredIds = desired?.map((node) => node.id).join(',') ?? ''
  const appendedIds = appended.map((node) => node.id).join(',')
  if (desired && desiredIds !== appendedIds) {
    try {
      finalList = await reorderProcessNodes(desired.map((node) => node.id))
      orderAdjusted = true
    } catch {
      orderFailed = true
      try {
        finalList = await fetchProcessNodes()
      } catch {
        finalList = appended
      }
    }
  }

  nodes.value = finalList
  selectedId.value = created.id
  flashNode(created.id)
  if (orderFailed) {
    ui.toast(`节点「${created.name}」已创建，但位置调整失败，已放在流程末尾`)
    return
  }
  const position = finalList.findIndex((node) => node.id === created.id) + 1
  if (orderAdjusted && position > 0) {
    ui.toast(`节点「${created.name}」已创建并插入到第 ${position} 位`)
  } else {
    ui.toast(`节点「${created.name}」已创建`)
  }
}

async function submitForm(): Promise<void> {
  if (saving.value) return
  formError.value = ''
  if (!validateForm()) {
    focusFirstInvalid()
    return
  }
  saving.value = true
  try {
    if (editing.value) {
      const builtin = editing.value.builtin
      const updated = await updateProcessNode(editing.value.id, {
        name: form.name.trim(),
        // 内置节点的类型与审批状态机绑定（SUBMIT / AREA_APPROVAL / SITE_APPROVAL），
        // 留空表示保持原类型；处理角色仍需带上原值以通过非空校验（改动会被后端拒绝）。
        nodeType: builtin ? '' : form.nodeType,
        roleCode: builtin ? editing.value.roleCode : form.roleCode,
        description: form.description.trim(),
        enabled: builtin ? undefined : form.enabled,
        beforeStatus: form.beforeStatus,
        approveStatus: form.approveStatus,
        rejectStatus: form.rejectStatus,
      })
      replaceNode(updated)
      selectedId.value = updated.id
      flashNode(updated.id)
      formOpen.value = false
      ui.toast(builtin ? '内置节点配置已保存' : `节点「${updated.name}」已保存`)
    } else {
      const created = await createProcessNode({
        name: form.name.trim(),
        nodeType: form.nodeType,
        roleCode: form.roleCode,
        description: form.description.trim(),
        enabled: form.enabled,
        beforeStatus: form.beforeStatus,
        approveStatus: form.approveStatus,
        rejectStatus: form.rejectStatus,
      })
      await placeCreatedNode(created)
      formOpen.value = false
    }
  } catch (error) {
    formError.value = applyServerFieldErrors(error)
  } finally {
    saving.value = false
  }
}

/* -------------------------------- 删除 -------------------------------- */

const confirmNode = ref<ProcessNodeVO | null>(null)
const deleting = ref(false)
const confirmMessage = computed(() => {
  const node = confirmNode.value
  if (!node) return ''
  return `删除扩展节点「${node.name}」（${node.nodeTypeLabel} · ${node.roleLabel}）后不可恢复，确定删除吗？`
})

function askDelete(node: ProcessNodeVO): void {
  if (node.builtin) return
  confirmNode.value = node
}

async function runDelete(): Promise<void> {
  const node = confirmNode.value
  if (!node || deleting.value) return
  deleting.value = true
  try {
    await deleteProcessNode(node.id)
    const previousIndex = nodes.value.findIndex((item) => item.id === node.id)
    nodes.value = nodes.value.filter((item) => item.id !== node.id)
    confirmNode.value = null
    if (selectedId.value === node.id) {
      const next = nodes.value[Math.min(previousIndex, nodes.value.length - 1)]
      selectedId.value = next?.id ?? null
    }
    ui.toast(`节点「${node.name}」已删除`)
  } catch (error) {
    ui.toast(adminErrorText(error, '删除失败'))
    confirmNode.value = null
    await load({ silent: true })
  } finally {
    deleting.value = false
  }
}

function closeDelete(): void {
  if (deleting.value) return
  confirmNode.value = null
}

/* ------------------------------ 就近插入与复制 ------------------------------ */

function openCreateAt(where: 'before' | 'after'): void {
  const node = selectedNode.value
  if (!node) {
    openCreate()
    return
  }
  if (where === 'after') {
    openCreate(`after:${node.id}`)
    return
  }
  const index = nodeIndex(node)
  const previous = index > 0 ? nodes.value[index - 1] : null
  openCreate(previous ? `after:${previous.id}` : 'start')
}

const duplicating = ref(false)

function uniqueCopyName(sourceName: string): string {
  const base = sourceName.trim() || '未命名节点'
  // 复制「副本」节点时复用原始名称作为词干，依次生成 副本 / 副本2 / 副本3…
  const stem = base.replace(/\s+副本(\d+)?$/u, '').trim() || base
  const existing = new Set(nodes.value.map((node) => node.name.trim().toLowerCase()))
  const firstSuffix = ' 副本'
  let candidate = `${stem.slice(0, 64 - firstSuffix.length)}${firstSuffix}`
  let seq = 2
  while (existing.has(candidate.toLowerCase()) || candidate.length > 64) {
    const tail = ` 副本${seq}`
    candidate = `${stem.slice(0, 64 - tail.length)}${tail}`
    seq += 1
  }
  return candidate
}

async function duplicateSelected(): Promise<void> {
  const source = selectedNode.value
  if (!source || duplicating.value || moving.value) return
  duplicating.value = true
  try {
    const created = await createProcessNode({
      name: uniqueCopyName(source.name),
      nodeType: source.nodeType === 'APPROVAL' ? 'APPROVAL' : 'SUBMIT',
      roleCode: source.roleCode,
      description: source.description,
      enabled: source.enabled,
      beforeStatus: source.beforeStatus,
      approveStatus: source.approveStatus,
      rejectStatus: source.rejectStatus,
    })
    const rest = nodes.value.filter((node) => node.id !== created.id)
    const sourceAt = rest.findIndex((node) => node.id === source.id)
    const desired =
      sourceAt >= 0
        ? [...rest.slice(0, sourceAt + 1), created, ...rest.slice(sourceAt + 1)]
        : [...rest, created]
    let finalList: ProcessNodeVO[] = [...nodes.value, created]
    try {
      finalList = await reorderProcessNodes(desired.map((node) => node.id))
      ui.toast(`已复制节点「${source.name}」为「${created.name}」`)
    } catch {
      finalList = await fetchProcessNodes().catch(() => finalList)
      ui.toast(`节点「${created.name}」已创建，但位置调整失败，请拖拽到目标位置`)
    }
    nodes.value = finalList
    selectedId.value = created.id
    flashNode(created.id)
  } catch (error) {
    ui.toast(adminErrorText(error, '复制节点失败'))
  } finally {
    duplicating.value = false
  }
}

onMounted(() => {
  void load()
  void loadRoleOptions()
})

onBeforeUnmount(() => {
  if (flashTimer !== null) window.clearTimeout(flashTimer)
})
</script>

<template>
  <Teleport defer to="#admin-header-actions">
      <button type="button" class="admin-btn" :disabled="loading || moving" @click="load()">
        <AppIcon name="refresh" :size="15" />
        刷新
      </button>
      <button type="button" class="admin-btn primary" :disabled="moving" @click="openCreate()">
        <AppIcon name="plus" :size="15" />
        新增节点
      </button>
    </Teleport>

    <div class="admin-notice flow-notice">
      <AppIcon name="shield" :size="16" />
      <span class="flow-notice-text">
        内置节点「提交申请 → 片区经理审批 → 场保部审批」固定顺序、可改名称与状态配置；扩展节点可自由增删、启停、拖拽排序。
      </span>
      <button
        type="button"
        class="flow-notice-toggle"
        :aria-expanded="rulesOpen"
        @click="rulesOpen = !rulesOpen"
      >
        {{ rulesOpen ? '收起规则' : '查看规则' }}
      </button>
    </div>
    <div v-if="rulesOpen" class="flow-rules">
      <ul>
        <li>
          <b>内置节点</b>：与审批状态机绑定，可修改名称、说明与单据状态配置，不可删除、停用或互换先后顺序。
        </li>
        <li>
          <b>扩展节点</b>：可选择提交节点或审批节点，自由新增、复制、编辑、启停、删除，并拖拽或上移 / 下移调整位置（可跨过内置节点）。
        </li>
        <li>
          <b>单据状态</b>：每个节点配置处理前状态、通过后状态与驳回后状态；保存后立即对新发起的流程生效。
        </li>
        <li>
          <b>停用节点</b>：不参与新发起的申请流程，流程执行时自动跳过，链路中以虚线箭头标示。
        </li>
      </ul>
    </div>

    <!-- 流程链路总览 -->
    <section class="admin-card flow-chain-card">
      <div class="admin-card-head">
        <div>
          <div class="admin-card-title">流程链路</div>
          <div class="admin-card-sub">节点按顺序号从左到右执行，点击任一步骤可选中并查看节点配置</div>
        </div>
        <div class="flow-chain-summary">
          <span class="flow-pill"><b>{{ nodes.length }}</b> 个节点</span>
          <span class="flow-pill on"><b>{{ enabledCount }}</b> 启用</span>
          <span v-if="disabledCount > 0" class="flow-pill off"><b>{{ disabledCount }}</b> 停用</span>
        </div>
      </div>

      <div v-if="loading && nodes.length === 0" class="flow-chain flow-chain-skeleton" aria-hidden="true">
        <span v-for="i in 3" :key="i" class="flow-chain-skeleton-step"></span>
      </div>
      <div v-else-if="nodes.length === 0" class="flow-chain-empty">
        <AppIcon name="clipboard" :size="18" />
        <span>暂无流程节点，请稍后刷新或新增扩展节点</span>
      </div>
      <div v-else class="flow-chain">
        <template v-for="(node, index) in nodes" :key="node.id">
          <button
            type="button"
            class="flow-chain-step"
            :class="{ on: selectedId === node.id, builtin: node.builtin, off: !node.enabled, flash: flashId === node.id }"
            :aria-pressed="selectedId === node.id"
            :title="`查看节点「${node.name}」：${beforeShortWord(node.nodeType)} ${statusText(node.beforeStatus, node.beforeStatusLabel)} → ${approveShortWord(node.nodeType)} ${statusText(node.approveStatus, node.approveStatusLabel)}，驳回后 ${statusText(node.rejectStatus, node.rejectStatusLabel)}`"
            @click="selectNode(node)"
          >
            <span class="flow-chain-no">{{ index + 1 }}</span>
            <span class="flow-chain-main">
              <span class="flow-chain-name">{{ node.name }}</span>
              <span class="flow-chain-sub">
                {{ node.roleLabel }} · {{ node.nodeTypeLabel }}
                <em v-if="index === 0" class="flow-chain-end start">起点</em>
                <em v-if="index === nodes.length - 1" class="flow-chain-end end">终点</em>
              </span>
              <span class="flow-chain-status">
                {{ statusText(node.beforeStatus, node.beforeStatusLabel) }} → {{ statusText(node.approveStatus, node.approveStatusLabel) }}
              </span>
            </span>
            <span class="flow-chain-state" :class="node.enabled ? 'on' : 'off'">
              {{ node.enabled ? '启用' : '停用' }}
            </span>
          </button>
          <span
            v-if="index < nodes.length - 1"
            class="flow-chain-arrow"
            :class="{ skipped: !node.enabled || !nodes[index + 1].enabled }"
            :title="
              !node.enabled || !nodes[index + 1].enabled
                ? '相邻节点已停用，流程执行时会跳过停用节点'
                : ''
            "
            aria-hidden="true"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M5 12h13M13 6l6 6-6 6" />
            </svg>
          </span>
        </template>
        <button type="button" class="flow-chain-add" title="新增扩展节点" aria-label="新增扩展节点" @click="openCreate()">
          <AppIcon name="plus" :size="16" />
        </button>
      </div>
      <p v-if="disabledCount > 0 && nodes.length > 0" class="flow-chain-skip-note">
        <AppIcon name="warn" :size="13" />
        <span>虚线箭头表示相邻节点已停用，流程执行时会自动跳过停用节点。</span>
      </p>
    </section>

    <!-- 节点列表 + 配置面板 -->
    <div class="flow-layout">
      <section class="admin-card flow-list-card">
        <div class="admin-card-head">
          <div>
            <div class="admin-card-title">流程节点</div>
            <div class="admin-card-sub">拖拽左侧手柄调整顺序，或选中后在右侧上移 / 下移、就近插入与复制节点</div>
          </div>
          <div class="flow-head-meta">
            <span v-if="moving" class="flow-saving" role="status">
              <span class="flow-spinner"></span>
              正在保存顺序…
            </span>
            <span v-else class="admin-count">共 {{ nodes.length }} 个 · 启用 {{ enabledCount }}</span>
          </div>
        </div>

        <div class="flow-toolbar">
          <label class="flow-search">
            <AppIcon name="search" :size="15" />
            <input
              v-model="searchQuery"
              type="search"
              class="flow-search-input"
              placeholder="搜索节点名称、角色或说明"
              aria-label="搜索流程节点"
              autocomplete="off"
            />
            <button
              v-if="searchQuery"
              type="button"
              class="flow-search-clear"
              aria-label="清空搜索"
              @click="searchQuery = ''"
            >
              <AppIcon name="close" :size="13" />
            </button>
          </label>
          <div class="flow-filters" role="group" aria-label="按状态筛选流程节点">
            <button
              v-for="item in filterOptions"
              :key="item.value"
              type="button"
              class="flow-filter-chip"
              :class="{ on: filterMode === item.value }"
              :aria-pressed="filterMode === item.value"
              @click="filterMode = item.value"
            >
              {{ item.label }}
              <b>{{ filterCounts[item.value] }}</b>
            </button>
          </div>
        </div>
        <div v-if="hasActiveFilter" class="flow-filter-note">
          <AppIcon name="filter" :size="13" />
          <span>已显示 {{ visibleNodes.length }} / {{ nodes.length }} 个节点；筛选状态下暂不支持拖拽或调整顺序。</span>
          <button type="button" class="flow-link-btn" @click="clearFilters">清空筛选</button>
        </div>

        <div
          v-if="dragId !== null"
          class="flow-drag-banner"
          :class="{ invalid: dropInvalid }"
          role="status"
          aria-live="polite"
        >
          <AppIcon :name="dropInvalid ? 'warn' : 'refresh'" :size="14" />
          <span>{{ dragBanner }}</span>
        </div>

        <div v-if="loadError && nodes.length > 0" class="admin-error flow-inline-error" role="alert">
          <AppIcon name="warn" :size="16" />
          <span>{{ loadError }}</span>
          <button type="button" class="admin-btn sm" @click="load()">重试</button>
        </div>

        <div v-if="loading && nodes.length === 0" class="flow-skeleton-list" aria-label="正在加载流程节点">
          <div v-for="i in 3" :key="i" class="flow-skeleton">
            <span class="flow-skeleton-handle"></span>
            <span class="flow-skeleton-icon"></span>
            <span class="flow-skeleton-main">
              <span></span>
              <span></span>
            </span>
          </div>
        </div>
        <div v-else-if="nodes.length === 0 && loadError" class="admin-error" role="alert">
          <AppIcon name="warn" :size="16" />
          <span>{{ loadError }}</span>
          <button type="button" class="admin-btn sm" @click="load()">重试</button>
        </div>
        <div v-else-if="!loading && nodes.length === 0" class="admin-empty">暂无流程节点</div>
        <div v-else-if="visibleNodes.length === 0" class="flow-filter-empty">
          <AppIcon name="search" :size="18" />
          <span>没有符合当前筛选条件的流程节点</span>
          <button type="button" class="admin-btn sm" @click="clearFilters">清空筛选</button>
        </div>
        <ul
          v-else
          class="flow-list"
          :class="{ 'is-dragging': dragId !== null, 'is-saving': moving }"
          @dragleave="onListDragLeave"
        >
          <li
            v-for="node in visibleNodes"
            :key="node.id"
            class="flow-item"
            :data-node-id="node.id"
            :class="{
              on: selectedId === node.id,
              builtin: node.builtin,
              off: !node.enabled,
              dragging: dragId === node.id,
              'drop-before': dragOverId === node.id && dropPlacement === 'before' && !dropInvalid,
              'drop-after': dragOverId === node.id && dropPlacement === 'after' && !dropInvalid,
              'drop-invalid-before': dragOverId === node.id && dropPlacement === 'before' && dropInvalid,
              'drop-invalid-after': dragOverId === node.id && dropPlacement === 'after' && dropInvalid,
              busy: rowBusyId === node.id,
              flash: flashId === node.id,
            }"
            @dragover="onDragOver($event, node)"
            @drop="onDrop($event, node)"
          >
            <button
              type="button"
              class="flow-handle"
              :class="{ locked: hasActiveFilter }"
              :draggable="!hasActiveFilter && !(moving || rowBusyId !== null)"
              :aria-label="`拖拽或使用方向键调整「${node.name}」的顺序`"
              :title="
                hasActiveFilter
                  ? '筛选状态下不可调整顺序，请先清空筛选'
                  : '按住拖拽调整顺序，或聚焦后按 ↑ / ↓ 微调'
              "
              @click="selectNode(node)"
              @dragstart="onDragStart($event, node)"
              @dragend="resetDrag"
              @keydown.up.prevent="moveNodeByStep(nodeIndex(node), -1)"
              @keydown.down.prevent="moveNodeByStep(nodeIndex(node), 1)"
            >
              <svg viewBox="0 0 14 20" fill="currentColor" aria-hidden="true">
                <circle cx="4" cy="4" r="1.5" />
                <circle cx="10" cy="4" r="1.5" />
                <circle cx="4" cy="10" r="1.5" />
                <circle cx="10" cy="10" r="1.5" />
                <circle cx="4" cy="16" r="1.5" />
                <circle cx="10" cy="16" r="1.5" />
              </svg>
            </button>

            <button
              type="button"
              class="flow-item-main"
              :aria-pressed="selectedId === node.id"
              @click="selectNode(node)"
            >
              <span class="flow-step" :class="`type-${nodeTypeClass(node.nodeType)}`">
                <AppIcon :name="nodeIcon(node)" :size="16" />
              </span>
              <span class="flow-item-body">
                <span class="flow-item-top">
                  <span class="flow-item-order">{{ nodeIndex(node) + 1 }}</span>
                  <span class="flow-item-name">{{ node.name }}</span>
                  <span class="admin-tag" :class="node.builtin ? 'blue' : 'gray'">
                    {{ node.builtin ? '内置' : '扩展' }}
                  </span>
                  <span class="admin-tag" :class="nodeTypeTag(node)">{{ node.nodeTypeLabel }}</span>
                  <span v-if="!node.enabled" class="admin-tag red">已停用</span>
                </span>
                <span class="flow-item-meta">
                  <span>{{ node.roleLabel }}</span>
                  <span class="flow-dot-sep" aria-hidden="true"></span>
                  <span class="admin-status-text" :class="node.enabled ? 'on' : 'off'">
                    {{ node.enabled ? '已启用' : '已停用' }}
                  </span>
                </span>
                <span class="flow-item-status">
                  <span class="flow-status-chip before">
                    {{ beforeShortWord(node.nodeType) }}：{{ statusText(node.beforeStatus, node.beforeStatusLabel) }}
                  </span>
                  <span class="flow-status-chip approve">
                    {{ approveShortWord(node.nodeType) }}：{{ statusText(node.approveStatus, node.approveStatusLabel) }}
                  </span>
                  <span class="flow-status-chip reject">
                    驳回后：{{ statusText(node.rejectStatus, node.rejectStatusLabel) }}
                  </span>
                </span>
                <span v-if="node.description" class="flow-item-desc">{{ node.description }}</span>
              </span>
            </button>

            <div class="flow-item-side">
              <div class="flow-item-move">
                <button
                  type="button"
                  class="flow-icon-btn"
                  :disabled="!canMove(nodeIndex(node), -1)"
                  :title="moveTitle(nodeIndex(node), -1)"
                  :aria-label="`上移 ${node.name}`"
                  @click="moveNodeByStep(nodeIndex(node), -1)"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M12 19V5M6 11l6-6 6 6" />
                  </svg>
                </button>
                <button
                  type="button"
                  class="flow-icon-btn"
                  :disabled="!canMove(nodeIndex(node), 1)"
                  :title="moveTitle(nodeIndex(node), 1)"
                  :aria-label="`下移 ${node.name}`"
                  @click="moveNodeByStep(nodeIndex(node), 1)"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M12 5v14M6 13l6 6 6-6" />
                  </svg>
                </button>
              </div>
              <button
                type="button"
                class="admin-switch"
                :class="{ on: node.enabled, locked: node.builtin, busy: rowBusyId === node.id }"
                role="switch"
                :aria-checked="node.enabled"
                :aria-disabled="node.builtin || rowBusyId !== null || moving"
                :aria-label="`${node.enabled ? '停用' : '启用'}节点 ${node.name}`"
                :disabled="rowBusyId !== null || moving"
                :title="node.builtin ? '系统内置节点不可停用' : node.enabled ? '点击停用' : '点击启用'"
                @click="toggleNode(node)"
              ></button>
            </div>
          </li>
        </ul>

        <p class="flow-list-foot">
          内置节点的相对顺序固定为 提交申请 → 片区经理审批 → 场保部审批；扩展节点可拖拽到任意位置，也可在右侧配置面板用上移 / 下移微调，或就近插入、复制节点。停用节点不会参与新发起的申请流程。
        </p>
      </section>

      <aside class="admin-card flow-inspector">
        <template v-if="selectedNode">
          <div class="flow-insp-head">
            <span class="flow-step lg" :class="`type-${nodeTypeClass(selectedNode.nodeType)}`">
              <AppIcon :name="nodeIcon(selectedNode)" :size="18" />
            </span>
            <div class="flow-insp-title">
              <b>{{ selectedNode.name }}</b>
              <div class="admin-tag-row">
                <span class="admin-tag" :class="selectedNode.builtin ? 'blue' : 'gray'">
                  {{ selectedNode.builtin ? '系统内置' : '扩展节点' }}
                </span>
                <span class="admin-tag" :class="nodeTypeTag(selectedNode)">{{ selectedNode.nodeTypeLabel }}</span>
                <span class="admin-tag" :class="selectedNode.enabled ? 'green' : 'red'">
                  {{ selectedNode.enabled ? '已启用' : '已停用' }}
                </span>
              </div>
            </div>
            <div class="flow-insp-nav" role="group" aria-label="切换节点">
              <button
                type="button"
                class="flow-icon-btn"
                :disabled="selectedIndex <= 0"
                title="查看上一个节点"
                aria-label="查看上一个节点"
                @click="selectAdjacent(-1)"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M15 6l-6 6 6 6" />
                </svg>
              </button>
              <button
                type="button"
                class="flow-icon-btn"
                :disabled="selectedIndex >= nodes.length - 1"
                title="查看下一个节点"
                aria-label="查看下一个节点"
                @click="selectAdjacent(1)"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M9 6l6 6-6 6" />
                </svg>
              </button>
            </div>
          </div>

          <div class="flow-insp-tools">
            <button
              type="button"
              class="flow-tool-btn"
              title="在当前节点之前插入新的扩展节点"
              @click="openCreateAt('before')"
            >
              <AppIcon name="plus" :size="14" />
              此前插入
            </button>
            <button
              type="button"
              class="flow-tool-btn"
              title="在当前节点之后插入新的扩展节点"
              @click="openCreateAt('after')"
            >
              <AppIcon name="plus" :size="14" />
              此后插入
            </button>
            <button
              type="button"
              class="flow-tool-btn"
              :disabled="duplicating || moving"
              title="按当前配置复制为新的扩展节点，并放在其后面"
              @click="duplicateSelected()"
            >
              <AppIcon name="copy" :size="14" />
              {{ duplicating ? '复制中…' : '复制节点' }}
            </button>
          </div>

          <div class="flow-status-bar" :class="{ off: !selectedNode.enabled }">
            <div class="flow-status-text">
              <AppIcon :name="selectedNode.enabled ? 'check' : 'warn'" :size="15" />
              <div>
                <b>{{ selectedNode.enabled ? '节点正在生效' : '节点已停用' }}</b>
                <small>
                  {{ selectedNode.enabled
                    ? '该节点已纳入申请流程编排，可在下方调整顺序或配置。'
                    : '停用后不参与新发起的申请流程，可随时重新启用。' }}
                </small>
              </div>
            </div>
            <button
              v-if="!selectedNode.builtin"
              type="button"
              class="admin-btn sm"
              :class="selectedNode.enabled ? 'warn' : 'success'"
              :disabled="rowBusyId !== null || moving"
              @click="toggleNode(selectedNode)"
            >
              {{ rowBusyId === selectedNode.id ? '处理中…' : selectedNode.enabled ? '停用节点' : '启用节点' }}
            </button>
            <span v-else class="flow-lock-note">
              <AppIcon name="lock" :size="13" />
              必经环节 · 始终启用
            </span>
          </div>

          <div class="flow-desc-block">
            <div class="flow-block-label">节点说明</div>
            <p v-if="selectedNode.description">{{ selectedNode.description }}</p>
            <p v-else class="flow-empty-inline">暂无说明，可在编辑中补充该节点的处理内容或注意事项。</p>
          </div>

          <div class="flow-status-config">
            <div class="flow-status-config-head">
              <span class="flow-block-label">单据状态流转</span>
              <span class="flow-status-bind-tag">绑定审批结果</span>
            </div>
            <div class="flow-status-track">
              <div class="flow-status-node before">
                <small>{{ beforeShortWord(selectedNode.nodeType) }}</small>
                <b>{{ statusText(selectedNode.beforeStatus, selectedNode.beforeStatusLabel) }}</b>
              </div>
              <span class="flow-status-arrow" aria-hidden="true">→</span>
              <div class="flow-status-node approve">
                <small>{{ approveShortWord(selectedNode.nodeType) }}</small>
                <b>{{ statusText(selectedNode.approveStatus, selectedNode.approveStatusLabel) }}</b>
              </div>
            </div>
            <div class="flow-status-reject-row">
              <span>驳回后</span>
              <span class="flow-status-reject-arrow" aria-hidden="true">→</span>
              <b class="reject">{{ statusText(selectedNode.rejectStatus, selectedNode.rejectStatusLabel) }}</b>
            </div>
            <p class="flow-status-config-hint">
              审核前需处于「{{ statusText(selectedNode.beforeStatus, selectedNode.beforeStatusLabel) }}」；{{ approveShortWord(selectedNode.nodeType) }}与驳回后分别写入对应状态。
            </p>
          </div>

          <dl class="flow-meta-grid">
            <div>
              <dt>节点标识</dt>
              <dd class="mono">{{ selectedNode.nodeKey }}</dd>
            </div>
            <div>
              <dt>处理角色</dt>
              <dd>
                {{ selectedNode.roleLabel }}
                <small v-if="selectedRoleHint">{{ selectedRoleHint }}</small>
              </dd>
            </div>
            <div>
              <dt>顺序位置</dt>
              <dd>第 {{ selectedIndex + 1 }} 步（共 {{ nodes.length }} 步）</dd>
            </div>
            <div>
              <dt>最近更新</dt>
              <dd>{{ displayAdminTime(selectedNode.updatedAt) }}</dd>
            </div>
          </dl>

          <div class="flow-insp-actions">
            <button type="button" class="admin-btn primary-ghost" @click="openEdit(selectedNode)">
              <AppIcon name="edit" :size="15" />
              {{ selectedNode.builtin ? '编辑节点配置' : '编辑节点' }}
            </button>
            <button
              v-if="!selectedNode.builtin"
              type="button"
              class="admin-btn danger"
              :disabled="deleting"
              @click="askDelete(selectedNode)"
            >
              <AppIcon name="trash" :size="15" />
              删除节点
            </button>
          </div>

          <div class="flow-insp-move">
            <span class="flow-block-label">调整顺序</span>
            <div class="flow-insp-move-btns">
              <button
                type="button"
                class="admin-btn sm"
                :disabled="!canMove(selectedIndex, -1)"
                :title="moveTitle(selectedIndex, -1)"
                @click="moveNodeByStep(selectedIndex, -1)"
              >
                上移一位
              </button>
              <button
                type="button"
                class="admin-btn sm"
                :disabled="!canMove(selectedIndex, 1)"
                :title="moveTitle(selectedIndex, 1)"
                @click="moveNodeByStep(selectedIndex, 1)"
              >
                下移一位
              </button>
            </div>
          </div>

          <p v-if="selectedNode.builtin" class="flow-insp-tip">
            <AppIcon name="shield" :size="14" />
            <span>系统内置节点与审批状态机绑定：可修改名称、说明与单据状态配置，类型、处理角色与启用状态不可更改，也不可删除。</span>
          </p>
          <p v-else class="flow-insp-tip">
            <AppIcon name="clipboard" :size="14" />
            <span>扩展节点可自由启停、删除并拖拽到任意位置；单据状态配置调整后立即对后续审批生效。</span>
          </p>
        </template>

        <div v-else class="flow-insp-empty">
          <span class="flow-insp-empty-icon">
            <AppIcon name="clipboard" :size="22" />
          </span>
          <b>选择一个流程节点</b>
          <p>点击左侧节点查看配置、调整顺序，或直接新增扩展节点。</p>
          <button type="button" class="admin-btn primary-ghost" @click="openCreate()">
            <AppIcon name="plus" :size="15" />
            新增节点
          </button>
        </div>
      </aside>
    </div>

    <AdminModal :open="formOpen" :title="formTitle" :width="600" @close="closeForm">
      <form id="flow-node-form" class="flow-form" novalidate @submit.prevent="submitForm">
        <div v-if="isEdit && builtinEditing" class="flow-form-banner">
          <AppIcon name="lock" :size="15" />
          <span>系统内置节点与审批状态机绑定：可修改名称、说明与单据状态配置；节点类型、处理角色与启用状态不可更改。</span>
        </div>

        <div class="admin-form-grid">
          <label class="admin-field full" :class="{ 'has-error': formErrors.name }">
            <span class="flow-field-label">
              <span>节点名称 <em class="flow-required">*</em></span>
              <small>{{ form.name.length }} / 64</small>
            </span>
            <input
              ref="nameInput"
              v-model="form.name"
              class="admin-input"
              placeholder="如：安全负责人会签"
              maxlength="64"
              autocomplete="off"
            />
            <small v-if="formErrors.name" class="flow-field-error" role="alert">{{ formErrors.name }}</small>
          </label>

          <template v-if="isEdit && builtinEditing">
            <div class="flow-readonly-grid">
              <div class="flow-readonly-item">
                <span>节点类型</span>
                <b>{{ editing?.nodeTypeLabel }}</b>
              </div>
              <div class="flow-readonly-item">
                <span>处理角色</span>
                <b>{{ editing?.roleLabel }}</b>
              </div>
            </div>
          </template>
          <template v-else>
            <div class="admin-field full" role="radiogroup" aria-label="节点类型">
              <span>节点类型 <em class="flow-required">*</em></span>
              <div class="flow-type-options">
                <button
                  v-for="option in NODE_TYPE_OPTIONS"
                  :key="option.value"
                  type="button"
                  role="radio"
                  :aria-checked="form.nodeType === option.value"
                  class="flow-type-option"
                  :class="{ on: form.nodeType === option.value }"
                  @click="setFormNodeType(option.value)"
                >
                  <span class="flow-type-icon" :class="option.value.toLowerCase()">
                    <AppIcon :name="option.value === 'APPROVAL' ? 'shield' : 'doc'" :size="16" />
                  </span>
                  <span class="flow-type-text">
                    <b>{{ option.label }}</b>
                    <small>{{ option.hint }}</small>
                  </span>
                  <span class="flow-radio-dot" aria-hidden="true"></span>
                </button>
              </div>
              <small v-if="formErrors.nodeType" class="flow-field-error" role="alert">{{ formErrors.nodeType }}</small>
            </div>

            <label class="admin-field" :class="{ 'has-error': formErrors.roleCode }">
              <span>处理角色 <em class="flow-required">*</em></span>
              <select ref="roleSelect" v-model="form.roleCode" class="admin-select">
                <option v-for="role in roleOptions" :key="role.value" :value="role.value">
                  {{ role.label }}
                </option>
              </select>
              <small v-if="formErrors.roleCode" class="flow-field-error" role="alert">{{ formErrors.roleCode }}</small>
              <small v-else>{{ formRoleHint }}</small>
            </label>

            <label v-if="!isEdit" class="admin-field">
              <span>插入位置</span>
              <select v-model="form.insertPos" class="admin-select">
                <option value="end">流程末尾（默认）</option>
                <option value="start">流程最前面</option>
                <option v-for="node in nodes" :key="node.id" :value="`after:${node.id}`">
                  在「{{ node.name }}」之后
                </option>
              </select>
              <small>创建后仍可拖拽或上移 / 下移继续调整</small>
            </label>

            <div v-else class="admin-field">
              <span>启用状态</span>
              <div class="flow-toggle-field" :class="{ on: form.enabled }">
                <div class="flow-toggle-text">
                  <b>{{ form.enabled ? '已启用' : '已停用' }}</b>
                  <small>{{ form.enabled ? '保存后参与申请流程' : '保存后不参与新流程' }}</small>
                </div>
                <button
                  type="button"
                  class="admin-switch"
                  :class="{ on: form.enabled }"
                  role="switch"
                  :aria-checked="form.enabled"
                  aria-label="启用该节点"
                  @click="form.enabled = !form.enabled"
                ></button>
              </div>
            </div>
          </template>

          <div class="admin-field full flow-status-form">
            <div class="flow-status-form-head">
              <span class="flow-block-label">单据状态配置 <em class="flow-required">*</em></span>
              <small>配置该节点处理前后的单据状态，保存后与对应节点及审批结果绑定生效</small>
            </div>
            <div class="flow-status-form-grid">
              <label class="flow-status-cell" :class="{ 'has-error': formErrors.beforeStatus }">
                <span>{{ beforeEachWord(form.nodeType) }} <em class="flow-required">*</em></span>
                <select ref="beforeSelect" v-model="form.beforeStatus" class="admin-select">
                  <option v-for="code in formBeforeOptions" :key="code" :value="code">
                    {{ STATUS_LABELS[code] }}（{{ code }}）
                  </option>
                </select>
                <small v-if="formErrors.beforeStatus" class="flow-field-error" role="alert">
                  {{ formErrors.beforeStatus }}
                </small>
                <small v-else class="flow-cell-hint">
                  {{ isSubmitLike(form.nodeType) ? '提交节点仅可从草稿发起' : '仅审批前处于该状态的单据可在此节点审核' }}
                </small>
              </label>
              <label class="flow-status-cell" :class="{ 'has-error': formErrors.approveStatus }">
                <span>{{ approveAfterWord(form.nodeType) }} <em class="flow-required">*</em></span>
                <select ref="approveSelect" v-model="form.approveStatus" class="admin-select">
                  <option v-for="code in formApproveOptions" :key="code" :value="code">
                    {{ STATUS_LABELS[code] }}（{{ code }}）
                  </option>
                </select>
                <small v-if="formErrors.approveStatus" class="flow-field-error" role="alert">
                  {{ formErrors.approveStatus }}
                </small>
                <small v-else class="flow-cell-hint">
                  必须晚于{{ beforeEachWord(form.nodeType) }}
                </small>
              </label>
              <label class="flow-status-cell" :class="{ 'has-error': formErrors.rejectStatus }">
                <span>驳回后状态 <em class="flow-required">*</em></span>
                <select ref="rejectSelect" v-model="form.rejectStatus" class="admin-select">
                  <option v-for="code in REJECT_STATUSES" :key="code" :value="code">
                    {{ STATUS_LABELS[code] }}（{{ code }}）
                  </option>
                </select>
                <small v-if="formErrors.rejectStatus" class="flow-field-error" role="alert">
                  {{ formErrors.rejectStatus }}
                </small>
                <small v-else class="flow-cell-hint">驳回后单据退回的状态</small>
              </label>
            </div>
            <div class="flow-status-preview">
              <AppIcon name="refresh" :size="14" />
              <span>{{ formStatusPreview }}</span>
            </div>
          </div>

          <label class="admin-field full" :class="{ 'has-error': formErrors.description }">
            <span class="flow-field-label">
              <span>节点说明</span>
              <small>{{ form.description.length }} / 255</small>
            </span>
            <textarea
              ref="descInput"
              v-model="form.description"
              class="admin-textarea"
              rows="3"
              maxlength="255"
              placeholder="说明该节点的处理内容或注意事项（选填，最多 255 字）"
            ></textarea>
            <small v-if="formErrors.description" class="flow-field-error" role="alert">{{ formErrors.description }}</small>
          </label>

          <label v-if="!isEdit" class="admin-check-field full flow-enabled-check">
            <input v-model="form.enabled" type="checkbox" />
            <span>创建后立即启用（停用后可随时在列表中重新启用）</span>
          </label>
        </div>

        <p v-if="formError" class="admin-form-error" role="alert">
          <AppIcon name="warn" :size="14" />
          <span>{{ formError }}</span>
        </p>
      </form>
      <template #footer>
        <button type="button" class="admin-btn" :disabled="saving" @click="closeForm">取消</button>
        <button type="submit" form="flow-node-form" class="admin-btn primary" :disabled="saving">
          {{ saving ? (isEdit ? '保存中…' : '创建中…') : isEdit ? '保存修改' : '创建节点' }}
        </button>
      </template>
    </AdminModal>

    <AdminConfirmDialog
      :open="confirmNode !== null"
      title="删除流程节点"
      :message="confirmMessage"
      confirm-text="确认删除"
      :danger="true"
      :busy="deleting"
      @confirm="runDelete"
      @close="closeDelete"
    />
</template>
