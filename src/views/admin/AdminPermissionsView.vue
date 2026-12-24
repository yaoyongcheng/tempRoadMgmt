<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { useUiStore } from '@/stores/ui'
import {
  createAdminRole,
  deleteAdminRole,
  fetchAuthorizations,
  fetchPermissionConfig,
  updateAccountPermissions,
  updateRolePermissions,
} from '@/api/admin'
import { ApiError } from '@/api/http'
import type {
  AccountAuthorizationVO,
  PermissionConfigVO,
  PermissionVO,
  RoleVO,
} from '@/api/vo'
import { adminErrorText, adminRoleTagClass } from '@/utils/adminFormat'
import AdminModal from '@/components/admin/AdminModal.vue'
import AdminConfirmDialog from '@/components/admin/AdminConfirmDialog.vue'
import PermissionTree from '@/components/admin/PermissionTree.vue'
import AppIcon from '@/components/ui/AppIcon.vue'

const ui = useUiStore()

const tab = ref<'roles' | 'accounts'>('roles')

const BASE_ROLE_OPTIONS = [
  { value: 'LABOR', label: '劳务分包', hint: '提交占道申请，查看本人单据、实时地图与占道总图（只读）' },
  { value: 'AREA_MANAGER', label: '片区经理', hint: '负责绑定片区道路内的第一级审批（待审批 → 预审批）' },
  { value: 'MANAGER', label: '场保部管理员', hint: '负责第二级终审，可使用管理台配置能力' },
]

/* ------------------------------ 权限目录 / 角色 ------------------------------ */

const config = ref<PermissionConfigVO | null>(null)
const configLoading = ref(false)
const configError = ref('')
const selectedRoleCode = ref<string>('MANAGER')
const drafts = reactive<Record<string, string[]>>({})
const savingRole = ref(false)

/** 权限目录树（按移动端 / 管理端划分，逐级组织到页面与权限项） */
const permissionTree = computed(() => config.value?.tree ?? [])

/** 按扁平权限目录顺序整理权限码，保证保存与回显顺序稳定 */
function sortCodesByCatalog(codes: string[]): string[] {
  const order = new Map((config.value?.permissions ?? []).map((permission, index) => [permission.code, index]))
  return [...new Set(codes)].sort((left, right) => {
    const a = order.get(left)
    const b = order.get(right)
    return (a === undefined ? Number.MAX_SAFE_INTEGER : a) - (b === undefined ? Number.MAX_SAFE_INTEGER : b)
  })
}

const permissionMap = computed(() => {
  const map = new Map<string, PermissionVO>()
  for (const permission of config.value?.permissions ?? []) map.set(permission.code, permission)
  return map
})

const roles = computed<RoleVO[]>(() => config.value?.roles ?? [])
const builtinRoleCount = computed(() => roles.value.filter((role) => role.builtin).length)
const customRoleCount = computed(() => roles.value.filter((role) => !role.builtin).length)

const currentRole = computed<RoleVO | null>(
  () => roles.value.find((role) => role.code === selectedRoleCode.value) ?? null,
)

/** 劳务分包口径：内置劳务分包角色，或以 LABOR 为基础角色的自定义角色 */
function isLaborRole(role: Pick<RoleVO, 'code' | 'baseRole'> | null | undefined): boolean {
  return Boolean(role && (role.code === 'LABOR' || role.baseRole === 'LABOR'))
}

/** 账号是否按劳务分包口径运行（与移动端生效角色一致） */
function isLaborAccount(item: AccountAuthorizationVO): boolean {
  return item.account.role === 'LABOR' || item.account.baseRole === 'LABOR'
}

/**
 * 移动端固定可见、管理台角色配置必须保留的权限码：
 * 劳务分包（含通用分包）在移动端可只读查看占道总图，对应 map.overview；
 * 其他角色保持原有配置流程，不做额外强制。
 */
const requiredRoleCodes = computed<string[]>(() =>
  isLaborRole(currentRole.value) ? ['map.overview'] : [],
)

/* ------------------------------ 新增 / 删除角色 ------------------------------ */

const roleModalOpen = ref(false)
const roleCreating = ref(false)
const roleFormError = ref('')
const roleForm = reactive({
  code: '',
  name: '',
  description: '',
  baseRole: 'LABOR',
  copyPermissions: true,
})
const roleErrors = reactive({
  code: '',
  name: '',
  description: '',
  baseRole: '',
})
const roleCodeInput = ref<HTMLInputElement | null>(null)

const baseRoleHint = computed(() => {
  const option = BASE_ROLE_OPTIONS.find((item) => item.value === roleForm.baseRole)
  return option ? option.hint : ''
})
const copySourceRole = computed(() => roles.value.find((role) => role.code === roleForm.baseRole) ?? null)

function clearRoleErrors(): void {
  roleErrors.code = ''
  roleErrors.name = ''
  roleErrors.description = ''
  roleErrors.baseRole = ''
  roleFormError.value = ''
}

watch(
  () => [roleForm.code, roleForm.name, roleForm.description, roleForm.baseRole],
  () => {
    if (roleFormError.value) roleFormError.value = ''
  },
)

function openRoleModal(): void {
  roleForm.code = ''
  roleForm.name = ''
  roleForm.description = ''
  roleForm.baseRole = 'LABOR'
  roleForm.copyPermissions = true
  clearRoleErrors()
  roleModalOpen.value = true
  void nextTick(() => roleCodeInput.value?.focus())
}

function closeRoleModal(): void {
  if (roleCreating.value) return
  roleModalOpen.value = false
}

function onRoleCodeInput(): void {
  roleForm.code = roleForm.code.toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 16)
  if (roleErrors.code) roleErrors.code = ''
}

function validateRoleForm(): boolean {
  clearRoleErrors()
  const code = roleForm.code.trim().toUpperCase()
  const name = roleForm.name.trim()
  if (!code) {
    roleErrors.code = '请填写角色编码'
  } else if (!/^[A-Z][A-Z0-9_]{1,15}$/.test(code)) {
    roleErrors.code = '角色编码需以大写字母开头，仅包含大写字母、数字、下划线（2~16 位）'
  } else if (code === 'SUPER_ADMIN') {
    roleErrors.code = '角色编码 SUPER_ADMIN 为系统保留'
  } else if (roles.value.some((role) => role.code === code)) {
    roleErrors.code = '角色编码已存在，请更换编码'
  }
  if (!name) {
    roleErrors.name = '请填写角色名称'
  } else if (name.length > 64) {
    roleErrors.name = '角色名称不能超过 64 字'
  } else if (roles.value.some((role) => role.name.trim().toLowerCase() === name.toLowerCase())) {
    roleErrors.name = '角色名称已存在，请更换名称'
  }
  if (roleForm.description.trim().length > 255) {
    roleErrors.description = '角色说明不能超过 255 字'
  }
  if (!BASE_ROLE_OPTIONS.some((item) => item.value === roleForm.baseRole)) {
    roleErrors.baseRole = '请选择基础角色'
  }
  return !roleErrors.code && !roleErrors.name && !roleErrors.description && !roleErrors.baseRole
}

function applyRoleServerErrors(error: unknown): void {
  if (error instanceof ApiError && Array.isArray(error.data)) {
    let handled = false
    for (const raw of error.data as { field?: string; message?: string }[]) {
      const message = raw?.message?.trim()
      if (!message) continue
      if (raw.field === 'code') roleErrors.code = message
      else if (raw.field === 'name') roleErrors.name = message
      else if (raw.field === 'description') roleErrors.description = message
      else if (raw.field === 'baseRole') roleErrors.baseRole = message
      else if (!roleFormError.value) roleFormError.value = message
      handled = true
    }
    if (handled) return
  }
  roleFormError.value = adminErrorText(error, '角色创建失败，请稍后重试')
}

async function submitCreateRole(): Promise<void> {
  if (roleCreating.value) return
  if (!validateRoleForm()) {
    roleFormError.value = '请先修正标红的字段'
    return
  }
  roleCreating.value = true
  roleFormError.value = ''
  try {
    const created = await createAdminRole({
      code: roleForm.code.trim().toUpperCase(),
      name: roleForm.name.trim(),
      description: roleForm.description.trim(),
      baseRole: roleForm.baseRole,
      copyFrom: roleForm.copyPermissions ? roleForm.baseRole : '',
    })
    if (config.value) {
      config.value.roles = [...config.value.roles, created].sort(
        (left, right) => left.sortNo - right.sortNo || left.code.localeCompare(right.code),
      )
    }
    drafts[created.code] = [...created.permissions]
    selectedRoleCode.value = created.code
    roleModalOpen.value = false
    ui.toast(`角色「${created.name}」已创建，可继续调整权限`)
    void loadAuthorizations()
  } catch (error) {
    applyRoleServerErrors(error)
  } finally {
    roleCreating.value = false
  }
}

const deleteTarget = ref<RoleVO | null>(null)
const deleteBusy = ref(false)
const deleteMessage = computed(() => {
  const role = deleteTarget.value
  if (!role) return ''
  return `删除自定义角色「${role.name}（${role.code}）」后将同时移除其权限配置，且不可恢复。若仍有账号或流程节点使用该角色，需先调整后才能删除。确定删除吗？`
})

function askDeleteRole(role: RoleVO): void {
  if (role.builtin) {
    ui.toast('系统内置角色与登录及审批流程绑定，不可删除')
    return
  }
  deleteTarget.value = role
}

function closeDeleteRole(): void {
  if (deleteBusy.value) return
  deleteTarget.value = null
}

async function runDeleteRole(): Promise<void> {
  const role = deleteTarget.value
  if (!role || deleteBusy.value) return
  deleteBusy.value = true
  try {
    await deleteAdminRole(role.code)
    ui.toast(`角色「${role.name}」已删除`)
    if (selectedRoleCode.value === role.code) {
      const fallback = roles.value.find((item) => item.code !== role.code)
      selectedRoleCode.value = fallback?.code ?? ''
    }
    deleteTarget.value = null
    await Promise.all([loadConfig(), loadAuthorizations()])
  } catch (error) {
    ui.toast(adminErrorText(error, '删除角色失败'))
  } finally {
    deleteBusy.value = false
    deleteTarget.value = null
  }
}

const currentDraft = computed<string[]>(() => drafts[selectedRoleCode.value] ?? [])

const roleDirty = computed(() => {
  const role = currentRole.value
  if (!role) return false
  const draft = currentDraft.value
  if (draft.length !== role.permissions.length) return true
  const saved = new Set(role.permissions)
  return draft.some((code) => !saved.has(code))
})

function permissionName(code: string): string {
  return permissionMap.value.get(code)?.name ?? code
}

async function loadConfig(): Promise<void> {
  configLoading.value = true
  configError.value = ''
  try {
    const result = await fetchPermissionConfig()
    config.value = result
    for (const key of Object.keys(drafts)) delete drafts[key]
    for (const role of result.roles) drafts[role.code] = [...role.permissions]
    if (result.roles.length && !result.roles.some((role) => role.code === selectedRoleCode.value)) {
      selectedRoleCode.value = result.roles[result.roles.length - 1].code
    }
  } catch (error) {
    configError.value = adminErrorText(error, '权限配置加载失败')
  } finally {
    configLoading.value = false
  }
}

function selectRole(role: RoleVO): void {
  selectedRoleCode.value = role.code
}

/** 目录树勾选（分组节点批量 / 权限项单个）：按权限码集合合并到当前角色草稿 */
function onRoleToggle(codes: string[], checked: boolean): void {
  const next = new Set(currentDraft.value)
  const required = new Set(requiredRoleCodes.value)
  for (const code of codes) {
    // 移动端固定可见权限始终保留，取消勾选分组时也不会移除
    if (required.has(code)) {
      next.add(code)
      continue
    }
    if (checked) next.add(code)
    else next.delete(code)
  }
  drafts[selectedRoleCode.value] = sortCodesByCatalog([...next])
}

function resetRoleDraft(): void {
  const role = currentRole.value
  if (!role) return
  drafts[role.code] = [...role.permissions]
}

async function saveRole(): Promise<void> {
  const role = currentRole.value
  if (!role || savingRole.value) return
  // 保存前校验：移动端固定可见权限不可缺失，与后端保存校验同一口径
  const missing = requiredRoleCodes.value.filter((code) => !currentDraft.value.includes(code))
  if (missing.length) {
    drafts[role.code] = sortCodesByCatalog([...currentDraft.value, ...requiredRoleCodes.value])
    ui.toast(`劳务分包需保留占道总图只读权限：${missing.map(permissionName).join('、')}`)
    return
  }
  savingRole.value = true
  try {
    const updated = await updateRolePermissions(role.code, currentDraft.value)
    if (config.value) {
      const index = config.value.roles.findIndex((item) => item.code === updated.code)
      if (index >= 0) config.value.roles[index] = updated
    }
    drafts[role.code] = [...updated.permissions]
    ui.toast(`「${role.name}」的权限配置已保存`)
    void loadAuthorizations()
  } catch (error) {
    ui.toast(adminErrorText(error, '保存失败，请稍后重试'))
  } finally {
    savingRole.value = false
  }
}

/* -------------------------------- 账号授权 -------------------------------- */

const auths = ref<AccountAuthorizationVO[]>([])
const authLoading = ref(false)
const authError = ref('')
const authKeyword = ref('')

async function loadAuthorizations(): Promise<void> {
  authLoading.value = true
  authError.value = ''
  try {
    auths.value = await fetchAuthorizations(authKeyword.value)
  } catch (error) {
    authError.value = adminErrorText(error, '账号授权列表加载失败')
  } finally {
    authLoading.value = false
  }
}

const grantTarget = ref<AccountAuthorizationVO | null>(null)
const grantDraft = ref<string[]>([])
const grantSaving = ref(false)
const grantError = ref('')

const grantRoleSet = computed(() => new Set(grantTarget.value?.rolePermissions ?? []))

const grantEffectiveCount = computed(() => {
  const merged = new Set<string>(grantTarget.value?.rolePermissions ?? [])
  for (const code of grantDraft.value) merged.add(code)
  return merged.size
})

function openGrant(item: AccountAuthorizationVO): void {
  grantTarget.value = item
  grantDraft.value = [...item.grantedPermissions]
  grantError.value = ''
}

function closeGrant(): void {
  if (grantSaving.value) return
  grantTarget.value = null
}

/** 目录树勾选：角色自带权限（locked）不可取消，只合并其余权限码到额外授权草稿 */
function onGrantToggle(codes: string[], checked: boolean): void {
  const locked = grantRoleSet.value
  const next = new Set(grantDraft.value)
  for (const code of codes) {
    if (locked.has(code)) continue
    if (checked) next.add(code)
    else next.delete(code)
  }
  grantDraft.value = sortCodesByCatalog([...next])
}

async function saveGrant(): Promise<void> {
  const target = grantTarget.value
  if (!target || grantSaving.value) return
  grantSaving.value = true
  grantError.value = ''
  try {
    const updated = await updateAccountPermissions(target.account.id, grantDraft.value)
    const index = auths.value.findIndex((item) => item.account.id === updated.account.id)
    if (index >= 0) auths.value[index] = updated
    ui.toast(`已保存「${target.account.name}」的额外授权`)
    grantTarget.value = null
  } catch (error) {
    grantError.value = adminErrorText(error, '保存失败，请稍后重试')
  } finally {
    grantSaving.value = false
  }
}

function refreshAll(): void {
  void loadConfig()
  void loadAuthorizations()
}

watch(tab, (value) => {
  if (value === 'accounts') void loadAuthorizations()
})

onMounted(() => {
  void loadConfig()
  void loadAuthorizations()
})
</script>

<template>
  <Teleport defer to="#admin-header-actions">
      <button type="button" class="admin-btn" :disabled="configLoading || authLoading" @click="refreshAll">
        <AppIcon name="refresh" :size="15" />
        刷新
      </button>
      <button v-if="tab === 'roles'" type="button" class="admin-btn primary" @click="openRoleModal">
        <AppIcon name="plus" :size="15" />
        新增角色
      </button>
    </Teleport>

    <div class="admin-tabs-row">
      <div class="admin-tabs" role="tablist" aria-label="权限管理分类">
        <button
          type="button"
          role="tab"
          :aria-selected="tab === 'roles'"
          :class="{ on: tab === 'roles' }"
          @click="tab = 'roles'"
        >
          角色权限
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="tab === 'accounts'"
          :class="{ on: tab === 'accounts' }"
          @click="tab = 'accounts'"
        >
          账号授权
        </button>
      </div>
      <span class="admin-tabs-hint">角色权限为账号默认授权，账号授权在此基础上叠加额外权限</span>
    </div>

    <!-- 角色权限：左侧角色列表 + 右侧权限矩阵 -->
    <template v-if="tab === 'roles'">
      <div v-if="configError" class="admin-error">
        <AppIcon name="warn" :size="16" />
        <span>{{ configError }}</span>
        <button type="button" class="admin-btn sm" @click="loadConfig">重试</button>
      </div>
      <div v-else-if="configLoading && !config" class="admin-card admin-empty">正在加载权限配置…</div>
      <section v-else class="admin-split">
        <div class="admin-card admin-role-panel">
          <div class="admin-card-head">
            <div>
              <div class="admin-card-title">角色列表</div>
              <div class="admin-card-sub">
                共 {{ roles.length }} 个 · 内置 {{ builtinRoleCount }} 个 · 自定义 {{ customRoleCount }} 个
              </div>
            </div>
          </div>
          <button
            v-for="role in roles"
            :key="role.code"
            type="button"
            class="admin-role-item"
            :class="{ on: selectedRoleCode === role.code }"
            @click="selectRole(role)"
          >
            <div class="admin-role-top">
              <b>{{ role.name }}</b>
              <span class="admin-tag" :class="role.builtin ? 'gray' : 'purple'">{{ role.code }}</span>
            </div>
            <p>{{ role.description || '暂无角色说明' }}</p>
            <div class="admin-role-meta">
              <span>{{ (drafts[role.code] ?? role.permissions).length }} / {{ config?.permissions.length ?? 0 }} 项权限</span>
              <span class="admin-role-tags">
                <span v-if="!role.builtin" class="admin-tag blue">自定义 · {{ role.baseRoleLabel }}</span>
                <span v-if="isLaborRole(role)" class="admin-tag blue">占道总图只读</span>
                <span v-if="selectedRoleCode === role.code && roleDirty" class="admin-dirty">未保存</span>
              </span>
            </div>
          </button>
        </div>

        <div class="admin-card">
          <div v-if="!currentRole" class="admin-empty">暂无角色数据</div>
          <template v-else>
            <div class="admin-card-head">
              <div>
                <div class="admin-card-title">{{ currentRole.name }} · 权限配置</div>
                <div class="admin-card-sub">
                  {{ currentRole.builtin ? '内置角色' : `自定义角色 · 以${currentRole.baseRoleLabel}身份运行` }}；按移动端 / 管理端页面层级勾选该角色可使用的功能，保存后即时生效
                </div>
              </div>
              <div class="admin-row-actions">
                <button
                  v-if="!currentRole.builtin"
                  type="button"
                  class="admin-btn sm danger"
                  :disabled="savingRole"
                  @click="askDeleteRole(currentRole)"
                >
                  删除角色
                </button>
                <button type="button" class="admin-btn sm" :disabled="!roleDirty || savingRole" @click="resetRoleDraft">
                  重置
                </button>
                <button
                  type="button"
                  class="admin-btn sm primary"
                  :disabled="!roleDirty || savingRole"
                  @click="saveRole"
                >
                  {{ savingRole ? '保存中…' : '保存配置' }}
                </button>
              </div>
            </div>

            <PermissionTree
              :nodes="permissionTree"
              :selected="currentDraft"
              :required="requiredRoleCodes"
              mode="role"
              @toggle-codes="onRoleToggle"
            />

            <p v-if="requiredRoleCodes.length" class="admin-hint">
              劳务分包（含通用分包）在移动端可只读查看占道总图：已固定包含「查看占道总图（map.overview）」权限，保存时不可取消。
            </p>
            <p class="admin-hint">
              当前角色已选 {{ currentDraft.length }} 项权限。目录树按移动端 / 管理端页面层级组织；勾选分组节点可批量选择其下权限，部分选中时显示半选状态。内置角色不可删除；自定义角色可新增、删除并按需配置权限，登录入口与审批环节由所绑定的基础角色决定，调整后的权限同时用于账号授权页的生效权限计算。
            </p>
          </template>
        </div>
      </section>
    </template>

    <!-- 账号授权 -->
    <section v-else class="admin-card">
      <div class="admin-toolbar">
        <label class="admin-search">
          <AppIcon name="search" :size="16" />
          <input
            v-model="authKeyword"
            type="search"
            placeholder="搜索账号 / 姓名 / 单位"
            @keyup.enter="loadAuthorizations"
          />
        </label>
        <button type="button" class="admin-btn" @click="loadAuthorizations">查询</button>
        <span class="admin-toolbar-spacer"></span>
        <span class="admin-count">共 {{ auths.length }} 个账号</span>
      </div>

      <div v-if="authError" class="admin-error">
        <AppIcon name="warn" :size="16" />
        <span>{{ authError }}</span>
        <button type="button" class="admin-btn sm" @click="loadAuthorizations">重试</button>
      </div>
      <div v-else-if="authLoading && auths.length === 0" class="admin-empty">正在加载账号授权…</div>
      <div v-else-if="!authLoading && auths.length === 0" class="admin-empty">没有符合条件的账号</div>
      <div v-else class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>账号 / 姓名</th>
              <th>角色</th>
              <th>角色权限</th>
              <th>额外授权</th>
              <th>生效权限</th>
              <th class="col-actions">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in auths" :key="item.account.id">
              <td>
                <div class="admin-cell-main">{{ item.account.name }}</div>
                <div class="admin-cell-sub">{{ item.account.account }} · {{ item.account.unit }}</div>
              </td>
              <td>
                <span class="admin-tag" :class="adminRoleTagClass(item.account.role)">
                  {{ item.account.roleLabel }}
                </span>
              </td>
              <td class="admin-cell-num">
                <div>{{ item.rolePermissions.length }} 项</div>
                <div
                  v-if="isLaborAccount(item) && item.rolePermissions.includes('map.overview')"
                  class="admin-cell-sub"
                >
                  含占道总图只读
                </div>
              </td>
              <td>
                <div v-if="item.grantedPermissions.length" class="admin-tag-row">
                  <span
                    v-for="code in item.grantedPermissions"
                    :key="code"
                    class="admin-tag amber"
                    :title="permissionMap.get(code)?.description"
                  >
                    {{ permissionName(code) }}
                  </span>
                </div>
                <span v-else class="admin-muted">无</span>
              </td>
              <td class="admin-cell-num">{{ item.effectivePermissions.length }} 项</td>
              <td class="col-actions">
                <div class="admin-row-actions">
                  <button type="button" class="admin-btn sm primary-ghost" @click="openGrant(item)">授权</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <AdminModal
      :open="grantTarget !== null"
      :title="grantTarget ? `账号授权 · ${grantTarget.account.name}（${grantTarget.account.account}）` : '账号授权'"
      :width="680"
      @close="closeGrant"
    >
      <template v-if="grantTarget">
        <div class="grant-account-row">
          <span class="admin-tag" :class="adminRoleTagClass(grantTarget.account.role)">
            {{ grantTarget.account.roleLabel }}
          </span>
          <span class="admin-muted">{{ grantTarget.account.unit }} · {{ grantTarget.account.phone }}</span>
        </div>
        <p v-if="isLaborAccount(grantTarget)" class="admin-hint">
          劳务分包（含通用分包）在移动端可只读查看占道总图：角色自带权限已包含「查看占道总图（map.overview）」，已锁定不可取消。
        </p>

        <div class="grant-summary">
          <span>角色自带 <b>{{ grantTarget.rolePermissions.length }}</b> 项</span>
          <span>额外授权 <b>{{ grantDraft.length }}</b> 项</span>
          <span class="strong">生效 <b>{{ grantEffectiveCount }}</b> 项</span>
        </div>

        <div class="grant-section">
          <div class="perm-group-title">权限目录（角色自带权限已锁定不可取消，勾选其余节点叠加额外授权）</div>
          <PermissionTree
            :nodes="permissionTree"
            :selected="grantDraft"
            :locked="grantTarget.rolePermissions"
            mode="grant"
            @toggle-codes="onGrantToggle"
          />
        </div>

        <p v-if="grantError" class="admin-form-error">{{ grantError }}</p>
      </template>
      <template #footer>
        <button type="button" class="admin-btn" :disabled="grantSaving" @click="closeGrant">取消</button>
        <button type="button" class="admin-btn primary" :disabled="grantSaving" @click="saveGrant">
          {{ grantSaving ? '保存中…' : '保存授权' }}
        </button>
      </template>
    </AdminModal>

    <AdminModal :open="roleModalOpen" title="新增角色" :width="600" @close="closeRoleModal">
      <div class="admin-form-grid role-create-form">
        <div class="role-create-note full">
          <AppIcon name="shield" :size="15" />
          <span>自定义角色按所选「基础角色」登录与审批，功能权限可独立配置；仍会被账号管理与流程节点直接选用。</span>
        </div>
        <label class="admin-field" :class="{ 'has-error': roleErrors.code }">
          <span>角色编码 <em class="flow-required">*</em></span>
          <input
            ref="roleCodeInput"
            v-model="roleForm.code"
            class="admin-input"
            placeholder="如 AREA_SUPERVISOR"
            maxlength="16"
            autocomplete="off"
            spellcheck="false"
            @input="onRoleCodeInput"
          />
          <small v-if="roleErrors.code" class="flow-field-error" role="alert">{{ roleErrors.code }}</small>
          <small v-else>大写字母开头，仅字母、数字、下划线（2~16 位），创建后不可修改</small>
        </label>
        <label class="admin-field" :class="{ 'has-error': roleErrors.name }">
          <span>角色名称 <em class="flow-required">*</em></span>
          <input
            v-model="roleForm.name"
            class="admin-input"
            placeholder="如 片区巡检员"
            maxlength="64"
          />
          <small v-if="roleErrors.name" class="flow-field-error" role="alert">{{ roleErrors.name }}</small>
          <small v-else>显示在角色列表、账号角色与流程节点处理角色中</small>
        </label>
        <label class="admin-field full" :class="{ 'has-error': roleErrors.baseRole }">
          <span>基础角色 <em class="flow-required">*</em></span>
          <select v-model="roleForm.baseRole" class="admin-select" aria-label="基础角色">
            <option v-for="option in BASE_ROLE_OPTIONS" :key="option.value" :value="option.value">
              {{ option.label }}（{{ option.value }}）
            </option>
          </select>
          <small v-if="roleErrors.baseRole" class="flow-field-error" role="alert">{{ roleErrors.baseRole }}</small>
          <small v-else>
            {{ baseRoleHint }}。基础角色决定登录入口与审批层级，创建后不可修改。
            <template v-if="roleForm.baseRole === 'LABOR'">
              以劳务分包为基础角色时，默认保留移动端只读查看占道总图权限（map.overview）。
            </template>
          </small>
        </label>
        <label class="admin-field full" :class="{ 'has-error': roleErrors.description }">
          <span>角色说明</span>
          <textarea
            v-model="roleForm.description"
            class="admin-textarea"
            rows="2"
            maxlength="255"
            placeholder="简述该角色的职责范围与适用人员"
          ></textarea>
          <small v-if="roleErrors.description" class="flow-field-error" role="alert">{{ roleErrors.description }}</small>
        </label>
        <label class="admin-check-field full">
          <input v-model="roleForm.copyPermissions" type="checkbox" />
          <span>复制「{{ copySourceRole?.name ?? '基础角色' }}」的权限作为初始配置（创建后仍可单独调整）</span>
        </label>
      </div>
      <p v-if="roleFormError" class="admin-form-error" role="alert">{{ roleFormError }}</p>
      <template #footer>
        <button type="button" class="admin-btn" :disabled="roleCreating" @click="closeRoleModal">取消</button>
        <button type="button" class="admin-btn primary" :disabled="roleCreating" @click="submitCreateRole">
          {{ roleCreating ? '创建中…' : '创建角色' }}
        </button>
      </template>
    </AdminModal>

    <AdminConfirmDialog
      :open="deleteTarget !== null"
      title="删除角色"
      :message="deleteMessage"
      confirm-text="确认删除"
      danger
      :busy="deleteBusy"
      @confirm="runDeleteRole"
      @close="closeDeleteRole"
    />
</template>
