<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { PermissionNodeVO } from '@/api/vo'
import AppIcon from '@/components/ui/AppIcon.vue'

/**
 * 权限目录树
 *
 * - 按「端 → 模块 → 页面 → 权限项」层级展示，支持逐节点展开 / 折叠与全部展开 / 折叠；
 * - 勾选状态由权限码聚合：全部选中为 checked，部分选中为 indeterminate，未选为空；
 * - 回显：`selected` 为当前已勾选的权限码；`locked` 为角色自带（账号授权场景不可取消）的权限码，
 *   `required` 为移动端固定可见、角色配置必须保留的权限码（如劳务分包的占道总图只读权限）；
 *   锁定 / 必选节点始终显示为已选且禁用；统一通过 toggleCodes 事件抛出权限码集合，
 *   由父组件按作用域（角色草稿 / 账号额外授权）合并，保持既有按权限码保存的兼容性。
 */
const props = withDefaults(
  defineProps<{
    nodes: PermissionNodeVO[]
    selected: string[]
    locked?: string[]
    /** 移动端固定可见、角色配置必须保留的权限码（不可取消） */
    required?: string[]
    mode?: 'role' | 'grant'
  }>(),
  { locked: () => [], required: () => [], mode: 'role' },
)

const emit = defineEmits<{
  (e: 'toggleCodes', codes: string[], checked: boolean): void
}>()

interface TreeRow {
  node: PermissionNodeVO
  depth: number
  hasChildren: boolean
  expanded: boolean
  codes: string[]
  picked: number
  checked: boolean
  indeterminate: boolean
  allLocked: boolean
  allRequired: boolean
  stateText: string
  stateClass: 'on' | 'partial' | 'locked' | 'none'
}

const expandedKeys = ref<Set<string>>(new Set())
let knownExpandable = new Set<string>()

function collectExpandableKeys(nodes: PermissionNodeVO[], out: string[] = []): string[] {
  for (const node of nodes) {
    if (node.children?.length) {
      out.push(node.key)
      collectExpandableKeys(node.children, out)
    }
  }
  return out
}

function expandAll(): void {
  expandedKeys.value = new Set(collectExpandableKeys(props.nodes))
}

function collapseAll(): void {
  expandedKeys.value = new Set()
}

function toggleExpand(key: string): void {
  const next = new Set(expandedKeys.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  expandedKeys.value = next
}

// 首次拿到目录（或目录新增节点）时默认全部展开；之后保留用户手动折叠的选择
watch(
  () => props.nodes,
  (nodes) => {
    const keys = collectExpandableKeys(nodes)
    const next = new Set(expandedKeys.value)
    for (const key of keys) {
      if (!knownExpandable.has(key)) next.add(key)
    }
    expandedKeys.value = next
    knownExpandable = new Set(keys)
  },
  { immediate: true },
)

function collectCodes(node: PermissionNodeVO, out: string[] = []): string[] {
  if (node.nodeType === 'permission') {
    if (node.permissionCode) out.push(node.permissionCode)
    return out
  }
  for (const child of node.children ?? []) collectCodes(child, out)
  return out
}

const allCodes = computed<string[]>(() => {
  const out: string[] = []
  const walk = (nodes: PermissionNodeVO[]): void => {
    for (const node of nodes) {
      if (node.nodeType === 'permission') {
        if (node.permissionCode) out.push(node.permissionCode)
      } else {
        walk(node.children ?? [])
      }
    }
  }
  walk(props.nodes)
  return out
})

const lockedSet = computed(() => new Set(props.locked ?? []))
const requiredSet = computed(() => new Set(props.required ?? []))
/** 已选集合 = 当前勾选 + 角色自带（锁定）+ 移动端必选，用于聚合上层节点状态 */
const selectedSet = computed(() => new Set([
  ...(props.selected ?? []),
  ...(props.locked ?? []),
  ...(props.required ?? []),
]))

const selectedCount = computed(() => allCodes.value.filter((code) => selectedSet.value.has(code)).length)
const lockedCount = computed(() => allCodes.value.filter((code) => lockedSet.value.has(code)).length)
const requiredCount = computed(() => allCodes.value.filter((code) => requiredSet.value.has(code)).length)

const rows = computed<TreeRow[]>(() => {
  const result: TreeRow[] = []
  const expanded = expandedKeys.value
  const pickedSet = selectedSet.value
  const locked = lockedSet.value
  const required = requiredSet.value

  const walk = (nodes: PermissionNodeVO[], depth: number): void => {
    for (const node of nodes) {
      const codes = collectCodes(node)
      const total = codes.length
      const picked = codes.reduce((count, code) => count + (pickedSet.has(code) ? 1 : 0), 0)
      const checked = total > 0 && picked === total
      const indeterminate = picked > 0 && picked < total
      const allLocked = total > 0 && codes.every((code) => locked.has(code))
      const allRequired = total > 0 && codes.every((code) => required.has(code))
      const hasChildren = Boolean(node.children?.length)
      const isExpanded = hasChildren && expanded.has(node.key)

      let stateText = ''
      let stateClass: TreeRow['stateClass'] = 'none'
      if (node.nodeType === 'permission') {
        if (node.permissionCode && required.has(node.permissionCode)) {
          stateText = '移动端必选'
          stateClass = 'locked'
        } else if (node.permissionCode && locked.has(node.permissionCode)) {
          stateText = '角色已包含'
          stateClass = 'locked'
        } else if (checked) {
          stateText = '已选'
          stateClass = 'on'
        } else {
          stateText = '未选'
          stateClass = 'none'
        }
      } else if (checked) {
        stateText = `已选 ${total}/${total}`
        stateClass = 'on'
      } else if (picked > 0) {
        stateText = `部分已选 ${picked}/${total}`
        stateClass = 'partial'
      } else {
        stateText = `未选 0/${total}`
        stateClass = 'none'
      }

      result.push({
        node,
        depth,
        hasChildren,
        expanded: isExpanded,
        codes,
        picked,
        checked,
        indeterminate,
        allLocked,
        allRequired,
        stateText,
        stateClass,
      })
      if (isExpanded) walk(node.children ?? [], depth + 1)
    }
  }
  walk(props.nodes, 0)
  return result
})

function toggleRow(row: TreeRow): void {
  if (!row.codes.length) return
  // 移动端必选权限固定不可取消；账号授权场景下角色已包含的权限同样锁定
  const required = requiredSet.value
  const locked = lockedSet.value
  const codes = row.codes.filter(
    (code) => !required.has(code) && (props.mode !== 'grant' || !locked.has(code)),
  )
  if (!codes.length) return
  emit('toggleCodes', codes, !row.checked)
}
</script>

<template>
  <div class="perm-tree" :data-mode="mode">
    <div class="perm-tree-toolbar">
      <div class="perm-tree-summary">
        <span>共 <b>{{ allCodes.length }}</b> 项权限</span>
        <span class="perm-tree-sep">·</span>
        <span>已选 <b :class="{ 'is-active': selectedCount > 0 }">{{ selectedCount }}</b> 项</span>
        <template v-if="lockedCount > 0">
          <span class="perm-tree-sep">·</span>
          <span>角色自带 <b class="is-locked">{{ lockedCount }}</b> 项</span>
        </template>
        <template v-if="requiredCount > 0">
          <span class="perm-tree-sep">·</span>
          <span>移动端必选 <b class="is-locked">{{ requiredCount }}</b> 项</span>
        </template>
      </div>
      <div class="perm-tree-tools">
        <button type="button" class="admin-btn sm" @click="expandAll">展开全部</button>
        <button type="button" class="admin-btn sm" @click="collapseAll">折叠全部</button>
      </div>
    </div>

    <div v-if="!rows.length" class="admin-empty">暂无权限目录</div>
    <div v-else class="perm-tree-list" role="tree" aria-label="权限目录树">
      <div
        v-for="row in rows"
        :key="row.node.key"
        class="perm-tree-row"
        :class="[`is-${row.node.nodeType}`, `state-${row.stateClass}`, { locked: row.allLocked || row.allRequired }]"
        :style="{ '--perm-depth': row.depth }"
        role="treeitem"
        :aria-level="row.depth + 1"
        :aria-expanded="row.hasChildren ? row.expanded : undefined"
      >
        <button
          v-if="row.hasChildren"
          type="button"
          class="perm-tree-caret"
          :aria-label="`${row.expanded ? '折叠' : '展开'}${row.node.label}`"
          :title="row.expanded ? '折叠' : '展开'"
          @click="toggleExpand(row.node.key)"
        >
          <AppIcon name="chevron" :size="14" />
        </button>
        <span v-else class="perm-tree-caret ghost" aria-hidden="true"></span>

        <input
          type="checkbox"
          class="perm-tree-check"
          :checked="row.checked"
          :indeterminate.prop="row.indeterminate"
          :disabled="row.allLocked || row.allRequired"
          :aria-label="row.node.label"
          :title="row.allRequired ? '移动端固定可见权限，角色配置需保留' : row.allLocked ? '角色自带权限不可取消' : undefined"
          @change="toggleRow(row)"
        />

        <div class="perm-tree-main">
          <div class="perm-tree-line">
            <span class="perm-tree-label">{{ row.node.label }}</span>
            <code v-if="row.node.permissionCode" class="perm-tree-code">{{ row.node.permissionCode }}</code>
            <span class="perm-tree-state" :class="`state-${row.stateClass}`">{{ row.stateText }}</span>
          </div>
          <div v-if="row.node.path || row.node.description" class="perm-tree-sub">
            <span v-if="row.node.path" class="perm-tree-path">{{ row.node.path }}</span>
            <span v-if="row.node.description" class="perm-tree-desc">{{ row.node.description }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
