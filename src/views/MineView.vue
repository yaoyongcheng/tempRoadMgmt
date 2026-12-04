<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import AppShell from '@/components/shell/AppShell.vue'
import BottomSheet from '@/components/ui/BottomSheet.vue'
import AppIcon from '@/components/ui/AppIcon.vue'

const auth = useAuthStore()
const ui = useUiStore()
const router = useRouter()

const profile = computed(() => auth.profile)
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
          <AppIcon name="user" :size="30" />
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
        <button type="button" class="mine-row" @click="openInfo">
          <span class="mine-ico"><AppIcon name="doc" :size="18" /></span>
          <span>个人信息</span>
          <span class="mine-chev"><AppIcon name="chevron" :size="16" /></span>
        </button>

        <button
          v-if="auth.role === 'MANAGER'"
          type="button"
          class="mine-row"
          @click="router.push('/manager/meeting')"
        >
          <span class="mine-ico"><AppIcon name="clock" :size="18" /></span>
          <span>次日协调会</span>
          <span class="mine-chev"><AppIcon name="chevron" :size="16" /></span>
        </button>

        <button
          v-if="auth.role === 'MANAGER'"
          type="button"
          class="mine-row"
          @click="router.push('/map')"
        >
          <span class="mine-ico"><AppIcon name="map" :size="18" /></span>
          <span>占道总图</span>
          <span class="mine-chev"><AppIcon name="chevron" :size="16" /></span>
        </button>
      </div>

      <button type="button" class="btn ghost block" @click="logout">退出登录</button>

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
