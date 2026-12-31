<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Role } from '@/types'
import { useAuthStore } from '@/stores/auth'
import { useProjectStore } from '@/stores/project'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import AppIcon from '@/components/ui/AppIcon.vue'

const REMEMBER_KEY = 'hz-occupy-remember'

interface Remembered {
  account: string
  password: string
  role: Role
}

function readRemembered(): Remembered | null {
  try {
    const raw = localStorage.getItem(REMEMBER_KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as Partial<Remembered>
    if (!data.account) return null
    return {
      account: data.account,
      password: data.password || '',
      role: data.role === 'MANAGER' ? 'MANAGER' : 'LABOR',
    }
  } catch {
    return null
  }
}

const auth = useAuthStore()
const project = useProjectStore()
const ui = useUiStore()
const route = useRoute()
const router = useRouter()
const remembered = readRemembered()

/** 移动端可选项目（按后端配置的 mobile.enabled 过滤；单项目时只展示名称） */
const projectOptions = computed(() => project.availableMobileProjects)
const projectCode = computed({
  get: () => project.mobileActiveCode,
  set: (value: string) => {
    if (project.switchMobile(value)) error.value = ''
  },
})

onMounted(() => {
  void project.ensure()
})

/** 登录后回跳地址：仅接受站内业务路径，管理台路径不走这里 */
function redirectTarget(): string | null {
  const raw = route.query.redirect
  const target = Array.isArray(raw) ? raw[0] : raw
  if (typeof target !== 'string') return null
  if (!target.startsWith('/') || target.startsWith('//') || target.startsWith('/admin')) return null
  return target
}

const role = ref<Role>(remembered?.role || 'LABOR')
const account = ref(remembered?.account || '')
const password = ref(remembered?.password || '')
const showPassword = ref(false)
const remember = ref(Boolean(remembered))
const error = ref('')
const busy = ref(false)

function switchRole(next: Role): void {
  role.value = next
  error.value = ''
}

async function submit(): Promise<void> {
  if (busy.value) return
  if (!account.value.trim() || !password.value) {
    error.value = '请输入账号和密码'
    return
  }
  busy.value = true
  error.value = ''
  try {
    if (!project.loaded) await project.ensure()
    const who = await auth.login(account.value, password.value, role.value)
    if (remember.value) {
      localStorage.setItem(
        REMEMBER_KEY,
        JSON.stringify({ account: account.value.trim(), password: password.value, role: role.value }),
      )
    } else {
      localStorage.removeItem(REMEMBER_KEY)
    }
    ui.toast(`已登录 ${who.unit} · ${who.name}`)
    // 片区经理在业务上属于项目管理人员，同样进管理端；带了业务深链则优先回原页面
    const target = redirectTarget()
    const isStaff = who.role === 'MANAGER' || who.role === 'AREA_MANAGER'
    router.replace(target || (isStaff ? '/manager' : '/labor'))
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '登录失败，请稍后重试'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="login">
    <div class="login-hero">
      <p>您好，欢迎使用</p>
      <h1>
        水平交通临时占道
        <br />
        综合管理系统
      </h1>
      <svg
        class="login-sky"
        viewBox="0 0 375 150"
        preserveAspectRatio="xMidYMax meet"
        aria-hidden="true"
      >
        <path
          fill="rgba(255,255,255,0.16)"
          d="M0 150V96h28V62h22v34h18V38h34v58h22V72h36v28h18V48h34v52h28V78h32v36h22V42h34v58h22V86h25v64H0z"
        />
        <path
          fill="rgba(255,255,255,0.28)"
          d="M18 150V104h26V80h24v70H18zm150 0V92h28V58h26v92h-54zm214 0V98h28V72h24v78h-52z"
        />
      </svg>
    </div>

    <form class="login-card" @submit.prevent="submit">
      <!-- 移动端当前项目（默认展示配置的移动端名称“武汉储能二期”，后续多项目可在此切换） -->
      <div class="login-project">
        <span class="login-project-label">
          <AppIcon name="location" :size="15" />
          当前项目
        </span>
        <select
          v-if="projectOptions.length > 1"
          v-model="projectCode"
          class="login-project-select"
          aria-label="选择移动端项目"
        >
          <option v-for="item in projectOptions" :key="item.code" :value="item.code">
            {{ item.mobileName || item.name }}
          </option>
        </select>
        <b v-else class="login-project-name">{{ project.mobileName }}</b>
      </div>

      <div class="login-tabs" role="tablist" aria-label="选择身份">
        <button
          type="button"
          role="tab"
          :aria-selected="role === 'LABOR'"
          :class="{ on: role === 'LABOR' }"
          @click="switchRole('LABOR')"
        >
          劳务分包
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="role === 'MANAGER'"
          :class="{ on: role === 'MANAGER' }"
          @click="switchRole('MANAGER')"
        >
          项目管理人员
        </button>
      </div>

      <label class="login-field">
        <span>账号</span>
        <span class="login-input">
          <AppIcon name="user" :size="18" />
          <input
            v-model="account"
            placeholder="请输入账号"
            autocomplete="username"
            enterkeyhint="next"
            @input="error = ''"
          />
        </span>
      </label>

      <label class="login-field">
        <span>密码</span>
        <span class="login-input">
          <AppIcon name="lock" :size="18" />
          <input
            v-model="password"
            :type="showPassword ? 'text' : 'password'"
            placeholder="请输入密码"
            autocomplete="current-password"
            enterkeyhint="go"
            @input="error = ''"
          />
          <button
            type="button"
            class="eye"
            :aria-label="showPassword ? '隐藏密码' : '显示密码'"
            @click="showPassword = !showPassword"
          >
            <AppIcon :name="showPassword ? 'eye-off' : 'eye'" :size="18" />
          </button>
        </span>
      </label>

      <label class="remember">
        <input v-model="remember" type="checkbox" />
        记住密码
      </label>

      <p v-if="error" class="login-error">{{ error }}</p>

      <button type="submit" class="btn primary block login-submit" :disabled="busy">
        {{ busy ? '登录中…' : '登录' }}
      </button>
    </form>
  </div>
</template>
