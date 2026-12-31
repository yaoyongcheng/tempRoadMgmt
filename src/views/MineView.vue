<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useProjectStore } from '@/stores/project'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import AppShell from '@/components/shell/AppShell.vue'
import BottomSheet from '@/components/ui/BottomSheet.vue'
import AppIcon from '@/components/ui/AppIcon.vue'

const auth = useAuthStore()
const project = useProjectStore()
const ui = useUiStore()
const router = useRouter()

const profile = computed(() => auth.profile)
const projectSheet = ref(false)
const mobileProjects = computed(() => project.availableMobileProjects)
const info = ref(false)
const draft = ref({ name: profile.value.name, unit: profile.value.unit, phone: profile.value.phone })

function openInfo(): void {
  draft.value = { name: profile.value.name, unit: profile.value.unit, phone: profile.value.phone }
  info.value = true
}

async function save(): Promise<void> {
  if (!draft.value.name.trim() || !draft.value.unit.trim() || !draft.value.phone.trim()) {
    ui.toast('请填写姓名、单位和电话')
    return
  }
  try {
    const ok = await auth.updateProfile(draft.value)
    if (!ok) {
      ui.toast('保存失败')
      return
    }
    info.value = false
    ui.toast('个人信息已更新')
  } catch (error) {
    ui.toast(error instanceof ApiError ? error.message : '保存失败')
  }
}

function openProject(): void {
  if (mobileProjects.value.length > 1) {
    projectSheet.value = true
    return
  }
  ui.toast(`当前项目：${project.mobileName}`)
}

/** 切换移动端项目：账号归属项目不同，切换时先退出当前登录，再在登录页用对应项目账号登录 */
async function pickProject(code: string): Promise<void> {
  if (code === project.mobileActiveCode) {
    projectSheet.value = false
    return
  }
  await auth.logout()
  if (!project.switchMobile(code)) return
  projectSheet.value = false
  ui.toast(`已切换至 ${project.mobileName}，请重新登录`)
  router.replace('/')
}

async function logout(): Promise<void> {
  await auth.logout()
  ui.toast('已退出登录')
  router.replace('/')
}
</script>

<template>
  <AppShell title="我的" tab="mine">
    <div class="mine-page">
      <div class="mine-hero">
        <span class="mine-avatar" aria-hidden="true">
          <AppIcon name="user" :size="28" />
        </span>
        <div class="mine-id">
          <div class="mine-name">
            <b>{{ profile.name }}</b>
            <span class="mine-badge">{{ profile.title }}</span>
          </div>
          <p class="mine-phone">
            <AppIcon name="phone" :size="14" />
            {{ profile.phone }}
          </p>
          <p class="mine-unit">{{ profile.unit }}</p>
        </div>
      </div>

      <div class="mine-menu">
        <button type="button" class="mine-row" @click="openProject">
          <span class="mine-ico"><AppIcon name="location" :size="18" /></span>
          <span>当前项目</span>
          <b class="mine-project-name">{{ project.mobileName }}</b>
          <span v-if="mobileProjects.length > 1" class="mine-chev"><AppIcon name="chevron" :size="16" /></span>
        </button>
        <button type="button" class="mine-row" @click="openInfo">
          <span class="mine-ico"><AppIcon name="doc" :size="18" /></span>
          <span>个人信息</span>
          <span class="mine-chev"><AppIcon name="chevron" :size="16" /></span>
        </button>
      </div>

      <button type="button" class="btn ghost block" @click="logout">退出登录</button>

      <BottomSheet :open="projectSheet" title="切换项目" @close="projectSheet = false">
        <div class="project-pick-list">
          <button
            v-for="item in mobileProjects"
            :key="item.code"
            type="button"
            class="project-pick-item"
            :class="{ on: item.code === project.mobileActiveCode }"
            @click="pickProject(item.code)"
          >
            <span>{{ item.mobileName || item.name }}</span>
            <AppIcon v-if="item.code === project.mobileActiveCode" name="check" :size="18" />
          </button>
        </div>
        <p class="project-pick-tip">不同项目的数据相互隔离，切换项目会退出当前登录，请使用对应项目的账号重新登录。</p>
      </BottomSheet>

      <BottomSheet :open="info" title="个人信息" @close="info = false">
        <label class="form-row stack">
          <span>姓名</span>
          <input v-model="draft.name" placeholder="请输入姓名" />
        </label>
        <p class="mine-info-row">
          <span>身份</span>
          <b>{{ profile.title }}</b>
        </p>
        <label class="form-row stack">
          <span>所属单位</span>
          <input v-model="draft.unit" placeholder="请输入单位" />
        </label>
        <label class="form-row stack">
          <span>联系电话</span>
          <input v-model="draft.phone" inputmode="tel" placeholder="请输入电话" />
        </label>
        <button type="button" class="btn primary block" @click="save">保存</button>
      </BottomSheet>

    </div>
  </AppShell>
</template>
