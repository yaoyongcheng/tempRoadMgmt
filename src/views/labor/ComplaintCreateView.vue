<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useComplaintStore } from '@/stores/complaint'
import { useMapStore } from '@/stores/map'
import { useOccupyStore } from '@/stores/occupy'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import { occupyText, segmentText } from '@/utils/format'
import { compressImage } from '@/utils/image'
import { formatCnDate } from '@/utils/time'
import AppShell from '@/components/shell/AppShell.vue'
import StateView from '@/components/ui/StateView.vue'

const MAX_PHOTOS = 3

const route = useRoute()
const router = useRouter()
const map = useMapStore()
const occupy = useOccupyStore()
const complaints = useComplaintStore()
const ui = useUiStore()

const cameraRef = ref<HTMLInputElement | null>(null)
const albumRef = ref<HTMLInputElement | null>(null)
const reason = ref('')
const photos = ref<string[]>([])
const busy = ref(false)
const submitting = ref(false)
const loading = ref(true)

const id = computed(() => String(route.params.id || ''))
const app = computed(() => occupy.find(id.value))
const valid = computed(() => Boolean(app.value) && app.value?.status !== 'DRAFT')
const back = computed(() =>
  route.query.from === 'list' ? '/labor/complaints' : `/labor/app/${id.value}`,
)
const roadText = computed(() => {
  const item = app.value
  if (!item) return ''
  if (!item.segments.length) return item.roadNamesText || ''
  return item.segments
    .map((seg) => `${segmentText(seg, map.features)}（${occupyText(seg.occupyType)}）`)
    .join('；')
})

onMounted(async () => {
  const item = occupy.find(id.value)
  if (!item || !item.segments.length) await occupy.loadDetail(id.value)
  loading.value = false
})

async function addPhotos(files: FileList | null): Promise<void> {
  if (!files?.length) return
  const room = MAX_PHOTOS - photos.value.length
  if (room <= 0) {
    ui.toast(`最多 ${MAX_PHOTOS} 张照片`)
    return
  }
  if (files.length > room) ui.toast(`最多 ${MAX_PHOTOS} 张，已保留前 ${room} 张`)
  busy.value = true
  try {
    // 逐张处理：一张压不下来不该牵连其余几张
    const results = await Promise.allSettled(
      [...files].slice(0, room).map((file) => compressImage(file)),
    )
    const ok: string[] = []
    let oversized = 0
    for (const item of results) {
      if (item.status === 'fulfilled') ok.push(item.value)
      else if (item.reason instanceof Error && item.reason.message === 'too-large') oversized += 1
    }
    if (ok.length) photos.value = [...photos.value, ...ok].slice(0, MAX_PHOTOS)
    if (oversized) ui.toast(`${oversized} 张照片过大，已跳过`)
    else if (!ok.length) ui.toast('照片读取失败')
  } catch {
    ui.toast('照片读取失败')
  } finally {
    busy.value = false
    if (cameraRef.value) cameraRef.value.value = ''
    if (albumRef.value) albumRef.value.value = ''
  }
}

function removePhoto(index: number): void {
  photos.value = photos.value.filter((_, i) => i !== index)
}

async function submit(): Promise<void> {
  if (!app.value || submitting.value) return
  if (!reason.value.trim()) {
    ui.toast('请填写投诉原因')
    return
  }
  submitting.value = true
  try {
    const saved = await complaints.submitComplaint({
      appId: app.value.id,
      reason: reason.value,
      photos: photos.value,
    })
    ui.toast('投诉已提交')
    router.replace(`/labor/complaint-record/${saved.id}`)
  } catch (error) {
    ui.toast(error instanceof ApiError ? error.message : '投诉提交失败')
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <AppShell v-if="loading" title="现场投诉" back="/labor/complaints">
    <StateView loading />
  </AppShell>

  <AppShell v-else-if="!valid" title="现场投诉" back="/labor/complaints">
    <div class="empty">请选择一条已提交的占道申请</div>
  </AppShell>

  <AppShell v-else title="现场投诉" :back="back">
    <div class="form-sheet">
      <h3>{{ app?.code }}</h3>
      <div class="form-row">
        <span>占道位置</span>
        <b class="form-pick on">{{ roadText }}</b>
      </div>
      <div class="form-row">
        <span>占道时段</span>
        <b class="form-pick on">
          {{ app ? formatCnDate(app.date) : '' }} {{ app?.startTime }}–{{ app?.endTime }}
        </b>
      </div>
      <label class="form-row stack">
        <span><i>*</i>投诉原因</span>
        <textarea v-model="reason" rows="4" placeholder="说明现场被何人、何种情况占用" />
      </label>
      <div class="form-block">
        <span>现场照片</span>
        <p class="hint">最多 {{ MAX_PHOTOS }} 张，可拍照或从相册选择</p>
        <div v-if="photos.length" class="photo-grid">
          <div v-for="(src, index) in photos" :key="index" class="photo-item">
            <img :src="src" alt="现场照片" />
            <button type="button" aria-label="删除照片" @click="removePhoto(index)">×</button>
          </div>
        </div>
        <div v-if="photos.length < MAX_PHOTOS" class="photo-actions">
          <button type="button" class="photo-action" :disabled="busy" @click="cameraRef?.click()">
            {{ busy ? '处理中' : '拍照' }}
          </button>
          <button type="button" class="photo-action" :disabled="busy" @click="albumRef?.click()">
            {{ busy ? '处理中' : '从相册选择' }}
          </button>
        </div>
        <input
          ref="cameraRef"
          class="photo-input"
          type="file"
          accept="image/*"
          capture="environment"
          @change="addPhotos(($event.target as HTMLInputElement).files)"
        />
        <input
          ref="albumRef"
          class="photo-input"
          type="file"
          accept="image/*"
          multiple
          @change="addPhotos(($event.target as HTMLInputElement).files)"
        />
      </div>
    </div>
    <p class="hint">投诉会同步到场保部工作台，回复后可在「投诉」里查看。</p>

    <template #action>
      <button type="button" class="btn primary" :disabled="busy || submitting" @click="submit">
        {{ submitting ? '提交中…' : '提交投诉' }}
      </button>
    </template>
  </AppShell>
</template>
