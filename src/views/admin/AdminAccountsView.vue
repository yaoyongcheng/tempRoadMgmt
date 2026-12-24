<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import {
  createAdminAccount,
  deleteAdminAccount,
  fetchAdminRoles,
  listAdminAccounts,
  setAdminAccountStatus,
  updateAdminAccount,
} from '@/api/admin'
import type { AdminAccountVO, RoleVO } from '@/api/vo'
import { adminErrorText, adminRoleTagClass } from '@/utils/adminFormat'
import AdminModal from '@/components/admin/AdminModal.vue'
import AdminConfirmDialog from '@/components/admin/AdminConfirmDialog.vue'
import AppIcon from '@/components/ui/AppIcon.vue'

const auth = useAuthStore()
const ui = useUiStore()

const PAGE_SIZE = 10
const selfId = computed(() => Number(auth.profile.id))

/* -------------------------------- 列表 -------------------------------- */

const accounts = ref<AdminAccountVO[]>([])
const total = ref(0)
const totalPages = ref(0)
const page = ref(0)
const loading = ref(false)
const loadError = ref('')

const keyword = ref('')
const roleFilter = ref('')
const statusFilter = ref<'' | 'true' | 'false'>('')

/* -------------------------------- 角色列表 -------------------------------- */

const FALLBACK_ROLES: RoleVO[] = [
  { code: 'LABOR', name: '劳务分包', description: '提交占道申请，查看本人单据、实时地图与占道总图（只读）。', baseRole: 'LABOR', baseRoleLabel: '劳务分包', builtin: true, enabled: true, sortNo: 1, permissions: [] },
  { code: 'AREA_MANAGER', name: '片区经理', description: '', baseRole: 'AREA_MANAGER', baseRoleLabel: '片区经理', builtin: true, enabled: true, sortNo: 2, permissions: [] },
  { code: 'MANAGER', name: '场保部管理员', description: '', baseRole: 'MANAGER', baseRoleLabel: '场保部管理员', builtin: true, enabled: true, sortNo: 3, permissions: [] },
]
const roleOptions = ref<RoleVO[]>(FALLBACK_ROLES)

async function loadRoles(): Promise<void> {
  try {
    const list = await fetchAdminRoles()
    if (list.length) roleOptions.value = list
  } catch {
    /* 角色列表加载失败时保留内置角色兜底，账号列表仍可正常使用 */
  }
}

let loadSeq = 0

async function load(): Promise<void> {
  const seq = ++loadSeq
  loading.value = true
  loadError.value = ''
  try {
    const result = await listAdminAccounts({
      keyword: keyword.value.trim(),
      role: roleFilter.value || undefined,
      enabled: statusFilter.value === '' ? undefined : statusFilter.value === 'true',
      page: page.value,
      size: PAGE_SIZE,
    })
    if (seq !== loadSeq) return
    accounts.value = result.items
    total.value = result.total
    totalPages.value = result.totalPages
    if (result.totalPages > 0 && page.value >= result.totalPages) {
      page.value = result.totalPages - 1
      void load()
    }
  } catch (error) {
    if (seq === loadSeq) loadError.value = adminErrorText(error, '账号列表加载失败')
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

function applyFilters(): void {
  page.value = 0
  void load()
}

function goPage(next: number): void {
  if (next < 0 || (totalPages.value > 0 && next >= totalPages.value)) return
  page.value = next
  void load()
}

onMounted(() => {
  void loadRoles()
  void load()
})

/* ------------------------------ 新增 / 编辑 ------------------------------ */

const formOpen = ref(false)
const editing = ref<AdminAccountVO | null>(null)
const saving = ref(false)
const formError = ref('')
const isEdit = computed(() => editing.value !== null)
const editingSelf = computed(() => isEdit.value && editing.value?.id === selfId.value)
/** 超级管理员账号：登录账号与角色固定（不可在此修改），仅可改基础资料与重置密码 */
const editingSuper = computed(() => isEdit.value && editing.value?.role === 'SUPER_ADMIN')

const form = reactive({
  account: '',
  password: '',
  newPassword: '',
  name: '',
  unit: '',
  phone: '',
  title: '',
  role: 'LABOR',
  enabled: true,
})

function openCreate(): void {
  editing.value = null
  formError.value = ''
  Object.assign(form, {
    account: '',
    password: '',
    newPassword: '',
    name: '',
    unit: '',
    phone: '',
    title: '',
    role: 'LABOR',
    enabled: true,
  })
  formOpen.value = true
}

function openEdit(item: AdminAccountVO): void {
  editing.value = item
  formError.value = ''
  Object.assign(form, {
    account: item.account,
    password: '',
    newPassword: '',
    name: item.name,
    unit: item.unit,
    phone: item.phone,
    title: item.title,
    role: item.role,
    enabled: item.enabled,
  })
  formOpen.value = true
}

function closeForm(): void {
  if (saving.value) return
  formOpen.value = false
}

function validateForm(): string {
  const account = form.account.trim()
  if (!account) return '请填写登录账号'
  if (!/^[A-Za-z0-9_.-]{2,32}$/.test(account)) return '登录账号只能包含字母、数字、下划线、点和短横线（2~32 位）'
  if (!form.name.trim()) return '请填写姓名'
  if (!form.title.trim()) return '请填写职务'
  if (!form.unit.trim()) return '请填写所属单位'
  if (!form.phone.trim()) return '请填写联系电话'
  if (!/^[0-9+\-]{6,20}$/.test(form.phone.trim())) return '联系电话格式不正确'
  if (!isEdit.value) {
    if (form.password.length < 6 || form.password.length > 64) return '登录密码长度需为 6~64 位'
  } else if (form.newPassword && (form.newPassword.length < 6 || form.newPassword.length > 64)) {
    return '新密码长度需为 6~64 位'
  }
  return ''
}

async function submitForm(): Promise<void> {
  if (saving.value) return
  formError.value = validateForm()
  if (formError.value) return
  saving.value = true
  const base = {
    account: form.account.trim(),
    name: form.name.trim(),
    unit: form.unit.trim(),
    phone: form.phone.trim(),
    title: form.title.trim(),
    role: form.role,
  }
  try {
    if (editing.value) {
      await updateAdminAccount(editing.value.id, {
        ...base,
        newPassword: form.newPassword || undefined,
      })
      ui.toast('账号已更新')
    } else {
      await createAdminAccount({ ...base, password: form.password, enabled: form.enabled })
      ui.toast('账号已创建')
    }
    saving.value = false
    formOpen.value = false
    await load()
  } catch (error) {
    formError.value = adminErrorText(error, '保存失败，请稍后重试')
    saving.value = false
  }
}

/* --------------------------- 启停 / 删除确认 --------------------------- */

interface ConfirmState {
  title: string
  message: string
  confirmText: string
  danger?: boolean
  run: () => Promise<void>
}

const confirmState = ref<ConfirmState | null>(null)
const confirmBusy = ref(false)

function askToggle(item: AdminAccountVO): void {
  if (item.role === 'SUPER_ADMIN') {
    ui.toast('超级管理员账号用于登录管理台，不可停用')
    return
  }
  if (item.enabled && item.id === selfId.value) {
    ui.toast('不能停用当前登录账号')
    return
  }
  if (item.enabled) {
    confirmState.value = {
      title: '停用账号',
      message: `停用后「${item.name}（${item.account}）」将无法登录，已登录的会话也会立即失效。确定停用吗？`,
      confirmText: '确认停用',
      danger: true,
      run: async () => {
        await setAdminAccountStatus(item.id, false)
        ui.toast('账号已停用')
      },
    }
  } else {
    confirmState.value = {
      title: '启用账号',
      message: `确定重新启用「${item.name}（${item.account}）」吗？启用后该账号可正常登录。`,
      confirmText: '确认启用',
      run: async () => {
        await setAdminAccountStatus(item.id, true)
        ui.toast('账号已启用')
      },
    }
  }
}

function askDelete(item: AdminAccountVO): void {
  if (item.role === 'SUPER_ADMIN') {
    ui.toast('超级管理员账号用于登录管理台，不可删除')
    return
  }
  confirmState.value = {
    title: '删除账号',
    message: `删除「${item.name}（${item.account}）」后不可恢复，该账号的令牌、原因历史与授权会一并清理；如存在关联业务单据将无法删除，可改为停用。确定删除吗？`,
    confirmText: '确认删除',
    danger: true,
    run: async () => {
      await deleteAdminAccount(item.id)
      ui.toast('账号已删除')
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
    await load()
  }
}

function closeConfirm(): void {
  if (confirmBusy.value) return
  confirmState.value = null
}
</script>

<template>
  <Teleport defer to="#admin-header-actions">
      <button type="button" class="admin-btn" :disabled="loading" @click="load">
        <AppIcon name="refresh" :size="15" />
        刷新
      </button>
      <button type="button" class="admin-btn primary" @click="openCreate">
        <AppIcon name="plus" :size="15" />
        新增账号
      </button>
    </Teleport>

    <section class="admin-card">
      <div class="admin-toolbar">
        <label class="admin-search">
          <AppIcon name="search" :size="16" />
          <input
            v-model="keyword"
            type="search"
            placeholder="搜索账号 / 姓名 / 单位 / 电话"
            @keyup.enter="applyFilters"
          />
        </label>
        <select v-model="roleFilter" class="admin-select" aria-label="按角色筛选" @change="applyFilters">
          <option value="">全部角色</option>
          <option value="SUPER_ADMIN">超级管理员</option>
          <option v-for="role in roleOptions" :key="role.code" :value="role.code">
            {{ role.name }}{{ role.builtin ? '' : '（自定义）' }}
          </option>
        </select>
        <select v-model="statusFilter" class="admin-select" aria-label="按状态筛选" @change="applyFilters">
          <option value="">全部状态</option>
          <option value="true">已启用</option>
          <option value="false">已停用</option>
        </select>
        <button type="button" class="admin-btn" @click="applyFilters">查询</button>
        <span class="admin-toolbar-spacer"></span>
        <span class="admin-count">共 {{ total }} 个账号</span>
      </div>

      <div v-if="loadError" class="admin-error">
        <AppIcon name="warn" :size="16" />
        <span>{{ loadError }}</span>
        <button type="button" class="admin-btn sm" @click="load">重试</button>
      </div>
      <div v-else-if="loading && accounts.length === 0" class="admin-empty">正在加载账号…</div>
      <div v-else-if="!loading && accounts.length === 0" class="admin-empty">没有符合条件的账号</div>
      <div v-else class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>账号 / 姓名</th>
              <th>所属单位</th>
              <th>角色</th>
              <th>联系电话</th>
              <th>职务</th>
              <th>状态</th>
              <th class="col-actions">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in accounts" :key="item.id">
              <td>
                <div class="admin-cell-main">
                  {{ item.name }}
                  <span v-if="item.id === selfId" class="admin-tag gray ml6">当前账号</span>
                </div>
                <div class="admin-cell-sub">{{ item.account }}</div>
              </td>
              <td>
                <div class="admin-cell-plain">{{ item.unit }}</div>
                <div v-if="item.unitShort" class="admin-cell-sub">简称：{{ item.unitShort }}</div>
              </td>
              <td>
                <span class="admin-tag" :class="adminRoleTagClass(item.role)">{{ item.roleLabel }}</span>
              </td>
              <td class="admin-cell-num">{{ item.phone }}</td>
              <td>{{ item.title }}</td>
              <td>
                <span class="admin-status" :class="item.enabled ? 'on' : 'off'">
                  <i></i>{{ item.enabled ? '已启用' : '已停用' }}
                </span>
              </td>
              <td class="col-actions">
                <div class="admin-row-actions">
                  <button type="button" class="admin-btn sm" @click="openEdit(item)">编辑</button>
                  <button
                    type="button"
                    class="admin-btn sm"
                    :class="item.enabled ? 'warn' : 'success'"
                    :disabled="item.role === 'SUPER_ADMIN' || (item.enabled && item.id === selfId)"
                    :title="
                      item.role === 'SUPER_ADMIN'
                        ? '超级管理员账号不可停用'
                        : item.enabled && item.id === selfId
                          ? '不能停用当前登录账号'
                          : undefined
                    "
                    @click="askToggle(item)"
                  >
                    {{ item.enabled ? '停用' : '启用' }}
                  </button>
                  <button
                    type="button"
                    class="admin-btn sm danger"
                    :disabled="item.role === 'SUPER_ADMIN' || item.id === selfId"
                    :title="
                      item.role === 'SUPER_ADMIN'
                        ? '超级管理员账号不可删除'
                        : item.id === selfId
                          ? '不能删除当前登录账号'
                          : undefined
                    "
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

      <div v-if="totalPages > 1" class="admin-pager">
        <span>第 {{ page + 1 }} / {{ totalPages }} 页 · 每页 {{ PAGE_SIZE }} 条</span>
        <div class="admin-pager-actions">
          <button type="button" class="admin-btn sm" :disabled="page <= 0 || loading" @click="goPage(page - 1)">
            上一页
          </button>
          <button
            type="button"
            class="admin-btn sm"
            :disabled="page + 1 >= totalPages || loading"
            @click="goPage(page + 1)"
          >
            下一页
          </button>
        </div>
      </div>
    </section>

    <AdminModal :open="formOpen" :title="isEdit ? '编辑账号' : '新增账号'" :width="620" @close="closeForm">
      <div class="admin-form-grid">
        <label class="admin-field">
          <span>登录账号</span>
          <input
            v-model="form.account"
            class="admin-input"
            placeholder="字母、数字、下划线，2~32 位"
            maxlength="32"
            autocomplete="off"
            :disabled="editingSuper"
          />
          <small v-if="editingSuper">超级管理员账号的登录账号不可修改</small>
        </label>
        <label class="admin-field">
          <span>角色</span>
          <select v-model="form.role" class="admin-select" :disabled="editingSelf || editingSuper">
            <option v-if="form.role === 'SUPER_ADMIN'" value="SUPER_ADMIN">超级管理员</option>
            <option v-for="role in roleOptions" :key="role.code" :value="role.code">
              {{ role.name }}{{ role.builtin ? '' : `（自定义 · 按${role.baseRoleLabel}运行）` }}
            </option>
          </select>
          <small v-if="editingSuper">超级管理员账号的角色不可修改</small>
          <small v-else-if="editingSelf">不能修改当前登录账号的角色</small>
          <small v-else>角色决定账号登录后的功能范围与审批环节；自定义角色按所绑定的基础角色生效</small>
        </label>
        <label class="admin-field">
          <span>姓名</span>
          <input v-model="form.name" class="admin-input" placeholder="请输入真实姓名" maxlength="64" />
        </label>
        <label class="admin-field">
          <span>职务</span>
          <input
            v-model="form.title"
            class="admin-input"
            placeholder="如：劳务分包人员 / 片区经理 / 项目管理人员"
            maxlength="64"
          />
        </label>
        <label class="admin-field">
          <span>所属单位</span>
          <input
            v-model="form.unit"
            class="admin-input"
            placeholder="单位全称，保存时自动维护四字简称"
            maxlength="128"
          />
        </label>
        <label class="admin-field">
          <span>联系电话</span>
          <input v-model="form.phone" class="admin-input" inputmode="tel" placeholder="6~20 位数字" maxlength="20" />
        </label>
        <label v-if="!isEdit" class="admin-field">
          <span>登录密码</span>
          <input
            v-model="form.password"
            class="admin-input"
            type="password"
            placeholder="6~64 位"
            autocomplete="new-password"
          />
        </label>
        <label v-else class="admin-field">
          <span>重置密码（可选）</span>
          <input
            v-model="form.newPassword"
            class="admin-input"
            type="password"
            placeholder="留空表示不修改密码"
            autocomplete="new-password"
          />
        </label>
        <label v-if="!isEdit" class="admin-check-field full">
          <input v-model="form.enabled" type="checkbox" />
          <span>创建后立即启用账号</span>
        </label>
      </div>
      <p v-if="formError" class="admin-form-error">{{ formError }}</p>
      <template #footer>
        <button type="button" class="admin-btn" :disabled="saving" @click="closeForm">取消</button>
        <button type="button" class="admin-btn primary" :disabled="saving" @click="submitForm">
          {{ saving ? '保存中…' : isEdit ? '保存修改' : '创建账号' }}
        </button>
      </template>
    </AdminModal>

    <AdminConfirmDialog
      :open="confirmState !== null"
      :title="confirmState?.title ?? ''"
      :message="confirmState?.message ?? ''"
      :confirm-text="confirmState?.confirmText"
      :danger="confirmState?.danger"
      :busy="confirmBusy"
      @confirm="runConfirm"
      @close="closeConfirm"
    />
</template>
