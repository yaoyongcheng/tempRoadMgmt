<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useProjectStore } from '@/stores/project'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import AppIcon from '@/components/ui/AppIcon.vue'

/**
 * 管理台独立登录页（仅超级管理员）
 *
 * 与移动端业务登录页（/）完全分开：管理台路由未登录或业务角色访问时统一跳到这里，
 * 仅接受 SUPER_ADMIN 账号（后端登录接口同样拒绝其它角色使用管理台登录）。
 */

const auth = useAuthStore()
const project = useProjectStore()
const ui = useUiStore()
const router = useRouter()
const route = useRoute()

/** 管理台当前项目（未切换时为配置的默认项目，即武汉楚能二期） */
const projectCode = computed({
  get: () => project.adminActiveCode,
  set: (value: string) => {
    project.switchAdmin(value)
  },
})

onMounted(() => {
  void project.ensure()
})

/** 记住密码（仅管理台登录页自用）：登录成功才写入，取消勾选立即清除，下次进入自动回填账号与密码 */
const REMEMBER_KEY = 'hz-occupy-admin-remember'

interface RememberedAdmin {
  account: string
  password: string
}

function readRemembered(): RememberedAdmin | null {
  try {
    const raw = localStorage.getItem(REMEMBER_KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as Partial<RememberedAdmin>
    if (!data.account) return null
    return { account: data.account, password: data.password || '' }
  } catch {
    return null
  }
}

const remembered = readRemembered()

const account = ref(remembered?.account || '')
const password = ref(remembered?.password || '')
const remember = ref(Boolean(remembered))
const showPassword = ref(false)
const error = ref('')
const busy = ref(false)

/** 只接受管理台内部路径作为登录后回跳目标，避免跳到业务页面又被守卫弹回 */
function safeRedirect(): string {
  const raw = typeof route.query.redirect === 'string' ? route.query.redirect : ''
  if (raw === '/admin' || raw.startsWith('/admin/')) {
    if (!raw.startsWith('/admin/login')) return raw
  }
  return '/admin/accounts'
}

async function submit(): Promise<void> {
  if (busy.value) return
  const acc = account.value.trim()
  if (!acc || !password.value) {
    error.value = '请输入管理员账号和密码'
    return
  }
  busy.value = true
  error.value = ''
  try {
    if (!project.loaded) await project.ensure()
    const who = await auth.login(acc, password.value, 'SUPER_ADMIN')
    if (who.role !== 'SUPER_ADMIN') {
      auth.logoutLocal()
      error.value = '仅超级管理员账号可登录管理台'
      return
    }
    if (remember.value) {
      localStorage.setItem(REMEMBER_KEY, JSON.stringify({ account: acc, password: password.value }))
    } else {
      localStorage.removeItem(REMEMBER_KEY)
    }
    ui.toast(`欢迎，${who.name}`)
    await router.replace(safeRedirect())
  } catch (err) {
    if (err instanceof ApiError) {
      // 后端对非超管账号统一返回“账号与所选角色不匹配”，这里换成管理台口径提示
      if (err.status === 403 && err.message.includes('不匹配')) {
        error.value = '仅超级管理员账号可登录管理台，其它账号请前往移动端登录'
      } else {
        error.value = err.message
      }
    } else {
      error.value = '登录失败，请稍后重试'
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="admin-login">
    <section class="admin-login-brand">
      <div class="admin-login-brand-head">
        <span class="admin-login-brand-mark"><AppIcon name="shield" :size="22" /></span>
        <div>
          <b>占道管理台</b>
          <span>管理员桌面控制台</span>
        </div>
      </div>

      <div class="admin-login-brand-main">
        <p class="admin-login-kicker">ADMIN CONSOLE</p>
        <h1>管理员桌面管理台</h1>
        <p class="admin-login-brand-desc">
          集中维护平台登录账号、角色权限、地图版本与申请流程节点，保障占道申请审批流程稳定运行。
        </p>
        <ul class="admin-login-points">
          <li>账号管理</li>
          <li>权限管理</li>
          <li>地图管理</li>
          <li>申请流程节点</li>
        </ul>
      </div>

      <svg
        class="admin-login-brand-art"
        viewBox="0 0 600 180"
        preserveAspectRatio="xMidYMax slice"
        aria-hidden="true"
      >
        <path
          fill="rgba(255,255,255,0.06)"
          d="M0 180V128h34v-26h24v26h22V74h40v54h24V44h38v88h26V86h30v42h24V60h42v68h26V92h34v36h26V52h40v76h24V98h34v30h28V70h38v58h24v52z"
        />
        <path
          fill="rgba(255,255,255,0.10)"
          d="M70 180v-42h28v-20h26v62H70zm176 0V98h24V74h30v106h-54zm214 0v-56h26V96h28v84h-54z"
        />
      </svg>
      <p class="admin-login-brand-foot">水平交通临时占道综合管理系统</p>
    </section>

    <section class="admin-login-panel">
      <form class="admin-login-card" @submit.prevent="submit">
        <span class="admin-login-badge"><AppIcon name="shield" :size="20" /></span>
        <h2 class="admin-login-title">超级管理员登录</h2>
        <p class="admin-login-sub">请输入管理台专属账号与密码，当前项目：{{ project.adminName }}</p>

        <label class="admin-login-field">
          <span>所属项目</span>
          <span class="admin-login-input">
            <AppIcon name="location" :size="18" />
            <select v-model="projectCode" aria-label="选择管理台项目" autocomplete="off">
              <option v-for="item in project.adminProjects" :key="item.code" :value="item.code">
                {{ item.adminName || item.name }}
              </option>
            </select>
          </span>
        </label>

        <label class="admin-login-field">
          <span>管理员账号</span>
          <span class="admin-login-input">
            <AppIcon name="user" :size="18" />
            <input
              v-model="account"
              type="text"
              placeholder="请输入管理员账号"
              autocomplete="username"
              autocapitalize="off"
              spellcheck="false"
              autofocus
              @input="error = ''"
            />
          </span>
        </label>

        <label class="admin-login-field">
          <span>登录密码</span>
          <span class="admin-login-input">
            <AppIcon name="lock" :size="18" />
            <input
              v-model="password"
              :type="showPassword ? 'text' : 'password'"
              placeholder="请输入登录密码"
              autocomplete="current-password"
              @input="error = ''"
            />
            <button
              type="button"
              class="admin-login-eye"
              :aria-label="showPassword ? '隐藏密码' : '显示密码'"
              @click="showPassword = !showPassword"
            >
              <AppIcon :name="showPassword ? 'eye-off' : 'eye'" :size="18" />
            </button>
          </span>
        </label>

        <label class="admin-login-remember">
          <input v-model="remember" type="checkbox" />
          <span>记住密码</span>
        </label>

        <p v-if="error" class="admin-login-error" role="alert">
          <AppIcon name="warn" :size="15" />
          <span>{{ error }}</span>
        </p>

        <button type="submit" class="admin-login-submit" :disabled="busy">
          {{ busy ? '登录中…' : '登录管理台' }}
        </button>

        <p class="admin-login-footnote">
          仅限超级管理员账号登录，业务账号无法进入管理台；如需业务审批请前往移动端登录。
        </p>
      </form>
    </section>
  </main>
</template>
