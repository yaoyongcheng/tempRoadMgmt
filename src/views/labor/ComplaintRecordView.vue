<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useComplaintStore } from '@/stores/complaint'
import { formatCnDate, formatIsoCn } from '@/utils/time'
import AppShell from '@/components/shell/AppShell.vue'
import ComplaintPill from '@/components/ui/ComplaintPill.vue'
import StateView from '@/components/ui/StateView.vue'

const route = useRoute()
const complaints = useComplaintStore()

const id = computed(() => String(route.params.id || ''))
const item = computed(() => complaints.find(id.value))
const loading = ref(true)
const loadError = ref('')

async function load(): Promise<void> {
  loading.value = true
  loadError.value = ''
  const found = await complaints.loadDetail(id.value)
  loading.value = false
  if (!found) loadError.value = complaints.error || '没有这条投诉'
}

onMounted(load)
</script>

<template>
  <AppShell v-if="!item" title="投诉详情" back="/labor/complaints">
    <StateView
      :loading="loading"
      :error="loadError"
      :empty="!loading && !loadError ? '没有这条投诉' : ''"
      @retry="load"
    />
  </AppShell>

  <AppShell v-else title="投诉详情" back="/labor/complaints">
    <section class="block">
      <div class="between">
        <b>{{ item.appCode }}</b>
        <ComplaintPill :status="item.status" />
      </div>
      <p>{{ formatCnDate(item.date) }} {{ item.startTime }}–{{ item.endTime }}</p>
      <p>{{ item.roadText }}</p>
      <p>{{ item.reason }}</p>
      <div v-if="item.photos.length" class="photo-grid">
        <a v-for="(src, index) in item.photos" :key="index" :href="src" target="_blank" rel="noreferrer">
          <img :src="src" alt="现场照片" />
        </a>
      </div>
      <p class="hint">提交于 {{ formatIsoCn(item.createdAt) }}</p>
    </section>

    <section class="block">
      <h3>管理员回复</h3>
      <template v-if="item.status === 'REPLIED' && item.reply">
        <p>{{ item.reply.opinion }}</p>
        <p class="hint">
          {{ item.reply.dept }} {{ item.reply.operator }} · {{ formatIsoCn(item.reply.time) }}
        </p>
      </template>
      <p v-else class="hint">已提交，等待管理员回复</p>
    </section>
  </AppShell>
</template>
