<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { ComplaintStatus } from '@/types'
import { useComplaintStore } from '@/stores/complaint'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import { formatCnDate, formatIsoCn } from '@/utils/time'
import AppShell from '@/components/shell/AppShell.vue'
import ComplaintPill from '@/components/ui/ComplaintPill.vue'
import StateView from '@/components/ui/StateView.vue'

type Filter = 'ALL' | ComplaintStatus

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'ALL', label: '全部' },
  { id: 'SUBMITTED', label: '待回复' },
  { id: 'REPLIED', label: '已回复' },
]

const complaints = useComplaintStore()
const ui = useUiStore()
const filter = ref<Filter>('ALL')
const drafts = ref<Record<string, string>>({})
const busy = ref('')

onMounted(() => {
  void complaints.loadList()
})

const shown = computed(() =>
  complaints.complaints.filter((item) => filter.value === 'ALL' || item.status === filter.value),
)

async function reply(id: string): Promise<void> {
  const text = drafts.value[id] || ''
  if (!text.trim()) {
    ui.toast('请填写回复意见')
    return
  }
  if (busy.value) return
  busy.value = id
  try {
    await complaints.replyComplaint(id, text)
    drafts.value[id] = ''
    ui.toast('已回复')
  } catch (error) {
    ui.toast(error instanceof ApiError ? error.message : '回复失败')
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <AppShell title="投诉处理" tab="complaint">
    <div class="status-pills">
      <button
        v-for="item in FILTERS"
        :key="item.id"
        type="button"
        :class="{ on: filter === item.id }"
        @click="filter = item.id"
      >
        {{ item.label }}
      </button>
    </div>

    <StateView
      :loading="complaints.loading && !complaints.loaded"
      :error="complaints.error"
      :empty="
        shown.length === 0
          ? complaints.complaints.length === 0
            ? '暂无现场投诉'
            : '这个状态下还没有投诉'
          : ''
      "
      @retry="complaints.loadList()"
    />

    <article v-for="item in complaints.error ? [] : shown" :key="item.id" class="block">
      <div class="between">
        <b>{{ item.applicantUnit }}</b>
        <ComplaintPill :status="item.status" pending="待回复" />
      </div>
      <p class="code">{{ item.appCode }}</p>
      <p>{{ formatCnDate(item.date) }} {{ item.startTime }}–{{ item.endTime }}</p>
      <p>{{ item.roadText }}</p>
      <p>{{ item.reason }}</p>

      <div v-if="item.photos.length" class="photo-grid">
        <a
          v-for="(src, index) in item.photos"
          :key="`${item.id}-${index}`"
          :href="src"
          target="_blank"
          rel="noreferrer"
        >
          <img :src="src" alt="现场照片" />
        </a>
      </div>

      <p class="hint">{{ item.contact }} {{ item.phone }} · {{ formatIsoCn(item.createdAt) }}</p>

      <div v-if="item.status === 'REPLIED' && item.reply" class="reply-box">
        <b>回复意见</b>
        <p>{{ item.reply.opinion }}</p>
        <p class="hint">
          {{ item.reply.dept }} {{ item.reply.operator }} · {{ formatIsoCn(item.reply.time) }}
        </p>
      </div>
      <template v-else>
        <textarea
          v-model="drafts[item.id]"
          class="reply-input"
          rows="3"
          placeholder="填写回复意见"
        />
        <button type="button" class="btn primary block" :disabled="busy === item.id" @click="reply(item.id)">
          {{ busy === item.id ? '回复中…' : '回复' }}
        </button>
      </template>
    </article>
  </AppShell>
</template>
