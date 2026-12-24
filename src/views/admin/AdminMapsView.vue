<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useUiStore } from '@/stores/ui'
import {
  fetchAdminMapConfig,
  fetchAdminMapUpdates,
  fetchAdminMapVersionPicture,
  fetchAdminMapVersions,
  syncAdminMap,
} from '@/api/admin'
import type { AdminMapConfigVO, AdminMapVersionVO, MapSyncRecordVO } from '@/api/vo'
import { adminErrorText, displayAdminTime, formatAdminBytes } from '@/utils/adminFormat'
import AdminConfirmDialog from '@/components/admin/AdminConfirmDialog.vue'
import AdminModal from '@/components/admin/AdminModal.vue'
import AppIcon from '@/components/ui/AppIcon.vue'

const ui = useUiStore()

const UPDATES_SIZE = 10
const VERSIONS_SIZE = 10

const config = ref<AdminMapConfigVO | null>(null)
const versions = ref<AdminMapVersionVO[]>([])
const versionsPage = ref(0)
const loading = ref(false)
const loadError = ref('')

const updates = ref<MapSyncRecordVO[]>([])
const updatesPage = ref(0)
const updatesTotal = ref(0)
const updatesTotalPages = ref(0)
const updatesOpen = ref(false)
const updatesLoading = ref(false)
const updatesError = ref('')

const syncing = ref(false)
const syncConfirm = ref(false)

/** 地图编辑器免登录桥接页（新标签页打开，自动写入编辑器会话后跳转「地图及定位管理」） */
const editorSsoHref = '#/admin/editor-sso'

interface PreviewTarget {
  snapshotId: number
  title: string
  versionId: number
  versionDesc?: string
  pictureName: string
  pictureBytes?: number
}

const previewTarget = ref<PreviewTarget | null>(null)
const previewUrl = ref('')
const previewLoading = ref(false)
const previewError = ref('')
let previewSeq = 0

const previewTitle = computed(() =>
  previewTarget.value ? `地图预览图 · ${previewTarget.value.title}` : '地图预览图',
)

function revokePreviewUrl(): void {
  if (previewUrl.value) {
    URL.revokeObjectURL(previewUrl.value)
    previewUrl.value = ''
  }
}

async function loadPreview(): Promise<void> {
  const target = previewTarget.value
  if (!target) return
  const seq = ++previewSeq
  revokePreviewUrl()
  previewLoading.value = true
  previewError.value = ''
  try {
    const blob = await fetchAdminMapVersionPicture(target.snapshotId)
    if (seq !== previewSeq) return
    previewUrl.value = URL.createObjectURL(blob)
  } catch (error) {
    if (seq === previewSeq) previewError.value = adminErrorText(error, '预览图加载失败')
  } finally {
    if (seq === previewSeq) previewLoading.value = false
  }
}

function openPreview(version: AdminMapVersionVO): void {
  if (!version.pictureName) return
  previewTarget.value = {
    snapshotId: version.id,
    title: versionNameOf(version),
    versionId: version.versionId,
    versionDesc: version.versionDesc,
    pictureName: version.pictureName,
    pictureBytes: version.pictureBytes,
  }
  void loadPreview()
}

function closePreview(): void {
  previewSeq++
  previewTarget.value = null
  previewLoading.value = false
  previewError.value = ''
  revokePreviewUrl()
}

const current = computed(() => config.value?.current ?? null)
const versionsTotalPages = computed(() => Math.max(1, Math.ceil(versions.value.length / VERSIONS_SIZE)))
const visibleVersions = computed(() => {
  const start = versionsPage.value * VERSIONS_SIZE
  return versions.value.slice(start, start + VERSIONS_SIZE)
})

async function loadMap(): Promise<void> {
  loading.value = true
  loadError.value = ''
  try {
    const [cfg, list] = await Promise.all([fetchAdminMapConfig(), fetchAdminMapVersions()])
    config.value = cfg
    versions.value = list
    if (versionsPage.value >= Math.max(1, Math.ceil(list.length / VERSIONS_SIZE))) {
      versionsPage.value = 0
    }
  } catch (error) {
    loadError.value = adminErrorText(error, '地图信息加载失败')
  } finally {
    loading.value = false
  }
}

async function loadUpdates(page = updatesPage.value): Promise<void> {
  updatesLoading.value = true
  updatesError.value = ''
  try {
    const result = await fetchAdminMapUpdates(page, UPDATES_SIZE)
    updates.value = result.items
    updatesPage.value = result.page
    updatesTotal.value = result.total
    updatesTotalPages.value = result.totalPages
  } catch (error) {
    updatesError.value = adminErrorText(error, '更新记录加载失败')
  } finally {
    updatesLoading.value = false
  }
}

function goUpdatesPage(next: number): void {
  if (next < 0 || (updatesTotalPages.value > 0 && next >= updatesTotalPages.value)) return
  void loadUpdates(next)
}

function goVersionsPage(next: number): void {
  if (next < 0 || next >= versionsTotalPages.value) return
  versionsPage.value = next
}

function refreshAll(): void {
  void loadMap()
  void loadUpdates(updatesPage.value)
}

async function confirmSync(): Promise<void> {
  if (syncing.value) return
  syncConfirm.value = false
  syncing.value = true
  try {
    const result = await syncAdminMap()
    const snapshot = result.snapshot
    const versionText = snapshot
      ? snapshot.versionName || `v${snapshot.versionId}`
      : result.record.versionName || '最新版本'
    ui.toast(`地图已更新至 ${versionText}`)
  } catch (error) {
    ui.toast(adminErrorText(error, '地图更新失败，请稍后重试'))
  } finally {
    syncing.value = false
    await Promise.all([loadMap(), loadUpdates(0)])
  }
}

function versionNameOf(version: AdminMapVersionVO): string {
  return version.versionName || `v${version.versionId}`
}

function syncStatusClass(record?: MapSyncRecordVO | null): string {
  if (!record) return 'none'
  return record.status === 'SUCCESS' ? 'ok' : 'failed'
}

onMounted(() => {
  void loadMap()
  void loadUpdates(0)
})

onBeforeUnmount(() => {
  previewSeq++
  revokePreviewUrl()
})
</script>

<template>
  <Teleport defer to="#admin-header-actions">
      <button type="button" class="admin-btn" :disabled="loading || syncing" @click="refreshAll">
        <AppIcon name="refresh" :size="15" />
        刷新
      </button>
      <button type="button" class="admin-btn primary" :disabled="loading || syncing" @click="syncConfirm = true">
        <AppIcon name="refresh" :size="15" />
        {{ syncing ? '更新中…' : '立即更新地图' }}
      </button>
    </Teleport>

    <div v-if="loadError" class="admin-error">
      <AppIcon name="warn" :size="16" />
      <span>{{ loadError }}</span>
      <button type="button" class="admin-btn sm" @click="loadMap">重试</button>
    </div>

    <!-- 内嵌地图编辑器（工地数字地图管理云平台）：点击后自动登录并直达「地图及定位管理」 -->
    <section class="admin-card admin-editor-entry">
      <div class="admin-editor-entry-main">
        <span class="admin-editor-entry-icon"><AppIcon name="map" :size="20" /></span>
        <div class="admin-editor-entry-text">
          <div class="admin-card-title">工地数字地图管理云平台</div>
          <div class="admin-card-sub">免登录直达「地图及定位管理 / 地图列表」</div>
        </div>
      </div>
      <div class="admin-editor-entry-actions">
        <a class="admin-btn primary" :href="editorSsoHref" target="_blank" rel="noopener">
          <AppIcon name="external" :size="15" />
          打开地图编辑器
        </a>
      </div>
    </section>

    <div v-if="config" class="admin-map-grid">
      <section class="admin-card admin-map-current admin-map-summary">
        <div class="map-summary-top">
          <div class="map-summary-main">
            <div class="map-summary-label">当前地图版本</div>
            <div class="map-summary-headline">
              <template v-if="current">
                <span class="map-version-name">{{ current.versionName || `v${current.versionId}` }}</span>
                <span class="admin-tag green">生效中</span>
                <span class="map-summary-sub">版本 ID {{ current.versionId }} · 快照 #{{ current.id }}</span>
              </template>
              <template v-else>
                <span class="map-version-name">尚未同步</span>
                <span class="admin-tag amber">未生效</span>
              </template>
            </div>
            <p v-if="current?.versionDesc" class="map-summary-desc">{{ current.versionDesc }}</p>
          </div>
          <div v-if="current" class="map-summary-times">
            <span>源更新 <b>{{ displayAdminTime(current.sourceUpdatedAt) }}</b></span>
            <span>拉取入库 <b>{{ displayAdminTime(current.fetchedAt) }}</b></span>
          </div>
        </div>

        <template v-if="current">
          <div class="map-summary-stats">
            <div>
              <span>道路</span>
              <b>{{ current.roadCount }}</b>
              <small>条</small>
            </div>
            <div>
              <span>地块</span>
              <b>{{ current.polygonCount }}</b>
              <small>个</small>
            </div>
            <div>
              <span>折线</span>
              <b>{{ current.lineCount }}</b>
              <small>条</small>
            </div>
            <div>
              <span>点位</span>
              <b>{{ current.pointCount }}</b>
              <small>个</small>
            </div>
            <div>
              <span>历史版本</span>
              <b>{{ config.totalVersions }}</b>
              <small>个</small>
            </div>
            <div>
              <span>最近更新</span>
              <b class="stat-status" :class="syncStatusClass(config.lastSync)">
                {{ config.lastSync ? config.lastSync.statusLabel : '暂无记录' }}
              </b>
              <small :title="config.lastSync ? displayAdminTime(config.lastSync.startedAt) : ''">
                {{ config.lastSync ? displayAdminTime(config.lastSync.startedAt) : '尚未更新' }}
              </small>
            </div>
          </div>
          <div class="map-summary-foot">
            <span>系统编码 {{ config.systemCode }} · 项目 {{ config.projectId || '—' }}</span>
            <span>配置 v{{ config.versionId }} · 缓存 {{ config.cacheSeconds }} 秒</span>
            <span v-if="current.pictureName">
              预览图 {{ current.pictureName }}（{{ formatAdminBytes(current.pictureBytes) }}）
            </span>
            <span v-else>未抓取预览图</span>
          </div>
        </template>
        <div v-else class="admin-empty">
          还没有同步过地图资源，点击右上角「立即更新地图」从源系统拉取。
        </div>
      </section>
    </div>

    <section class="admin-card">
      <div class="admin-card-head">
        <div>
          <div class="admin-card-title">地图版本列表</div>
          <div class="admin-card-sub">每次同步生成一份版本快照，当前生效版本标记为「当前」</div>
        </div>
        <span class="admin-count">共 {{ versions.length }} 个版本</span>
      </div>

      <div v-if="loading && versions.length === 0" class="admin-empty">正在加载版本列表…</div>
      <div v-else-if="versions.length === 0" class="admin-empty">暂无地图版本记录</div>
      <div v-else class="admin-table-wrap">
        <table class="admin-table admin-table-compact">
          <thead>
            <tr>
              <th>版本</th>
              <th>要素统计</th>
              <th>预览图</th>
              <th>拉取入库</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="version in visibleVersions" :key="version.id">
              <td>
                <div class="admin-cell-main">{{ versionNameOf(version) }}</div>
                <div class="admin-cell-sub">
                  {{ version.versionDesc || `版本 ID ${version.versionId}` }} · #{{ version.id }}
                </div>
              </td>
              <td class="admin-cell-plain">
                道路 {{ version.roadCount }} · 地块 {{ version.polygonCount }} · 折线 {{ version.lineCount }} · 点位
                {{ version.pointCount }}
              </td>
              <td>
                <template v-if="version.pictureName">
                  <button
                    type="button"
                    class="map-pic-link"
                    :title="`点击查看预览图：${version.pictureName}`"
                    @click="openPreview(version)"
                  >
                    <AppIcon name="image" :size="15" />
                    <span class="admin-ellipsis">{{ version.pictureName }}</span>
                  </button>
                  <div class="admin-cell-sub">{{ formatAdminBytes(version.pictureBytes) }}</div>
                </template>
                <span v-else class="admin-muted">未抓取</span>
              </td>
              <td>
                <div class="admin-cell-plain">{{ displayAdminTime(version.fetchedAt) }}</div>
                <div class="admin-cell-sub">源更新 {{ displayAdminTime(version.sourceUpdatedAt) }}</div>
              </td>
              <td>
                <span class="admin-tag" :class="version.current ? 'green' : 'gray'">
                  {{ version.current ? '当前版本' : '历史版本' }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="versionsTotalPages > 1" class="admin-pager">
        <span>第 {{ versionsPage + 1 }} / {{ versionsTotalPages }} 页 · 每页 {{ VERSIONS_SIZE }} 条</span>
        <div class="admin-pager-actions">
          <button
            type="button"
            class="admin-btn sm"
            :disabled="versionsPage <= 0"
            @click="goVersionsPage(versionsPage - 1)"
          >
            上一页
          </button>
          <button
            type="button"
            class="admin-btn sm"
            :disabled="versionsPage + 1 >= versionsTotalPages"
            @click="goVersionsPage(versionsPage + 1)"
          >
            下一页
          </button>
        </div>
      </div>
    </section>

    <section class="admin-card admin-fold">
      <div class="admin-card-head">
        <div>
          <div class="admin-card-title">
            更新记录
            <span class="admin-count">共 {{ updatesTotal }} 条</span>
          </div>
          <div class="admin-card-sub">每次从源系统更新地图的成功 / 失败留痕</div>
        </div>
        <div class="admin-row-actions">
          <button
            v-if="updatesOpen"
            type="button"
            class="admin-btn sm"
            :disabled="updatesLoading"
            @click="loadUpdates(updatesPage)"
          >
            刷新记录
          </button>
          <button type="button" class="admin-btn sm" @click="updatesOpen = !updatesOpen">
            {{ updatesOpen ? '收起' : '展开查看' }}
          </button>
        </div>
      </div>

      <template v-if="updatesOpen">
        <div v-if="updatesError" class="admin-error">
          <AppIcon name="warn" :size="16" />
          <span>{{ updatesError }}</span>
          <button type="button" class="admin-btn sm" @click="loadUpdates(updatesPage)">重试</button>
        </div>
        <div v-else-if="updatesLoading && updates.length === 0" class="admin-empty">正在加载更新记录…</div>
        <div v-else-if="updates.length === 0" class="admin-empty">还没有地图更新记录</div>
        <div v-else class="admin-table-wrap">
          <table class="admin-table admin-table-compact">
            <thead>
              <tr>
                <th>开始时间</th>
                <th>操作人</th>
                <th>结果 / 目标版本</th>
                <th>耗时</th>
                <th>说明</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="record in updates" :key="record.id">
                <td class="admin-cell-num">{{ displayAdminTime(record.startedAt) }}</td>
                <td>{{ record.operatorName || '—' }}</td>
                <td>
                  <span class="admin-tag" :class="record.status === 'SUCCESS' ? 'green' : 'red'">
                    {{ record.statusLabel }}
                  </span>
                  <span v-if="record.versionName || record.versionId" class="admin-cell-sub admin-fold-target">
                    {{ record.versionName || `版本 ID ${record.versionId}` }}
                  </span>
                </td>
                <td class="admin-cell-num">{{ (record.durationMs / 1000).toFixed(1) }} s</td>
                <td>
                  <span :class="record.status === 'FAILED' ? 'admin-text-danger' : ''">
                    {{ record.message || '—' }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="updatesTotalPages > 1" class="admin-pager">
          <span>第 {{ updatesPage + 1 }} / {{ updatesTotalPages }} 页 · 每页 {{ UPDATES_SIZE }} 条</span>
          <div class="admin-pager-actions">
            <button
              type="button"
              class="admin-btn sm"
              :disabled="updatesPage <= 0 || updatesLoading"
              @click="goUpdatesPage(updatesPage - 1)"
            >
              上一页
            </button>
            <button
              type="button"
              class="admin-btn sm"
              :disabled="updatesPage + 1 >= updatesTotalPages || updatesLoading"
              @click="goUpdatesPage(updatesPage + 1)"
            >
              下一页
            </button>
          </div>
        </div>
      </template>
    </section>

    <AdminConfirmDialog
      :open="syncConfirm"
      title="立即更新地图"
      message="将从源系统重新拉取版本元数据、矢量资源与预览图并写入数据库，预计耗时 1~3 秒。更新失败时旧版本仍保持生效，并会记录失败原因。确定开始更新吗？"
      confirm-text="开始更新"
      :busy="syncing"
      @confirm="confirmSync"
      @close="syncConfirm = false"
    />

    <AdminModal
      :open="previewTarget !== null"
      :title="previewTitle"
      :width="960"
      @close="closePreview"
    >
      <div v-if="previewTarget" class="map-preview">
        <div class="map-preview-meta">
          <b>{{ previewTarget.title }}</b>
          <span v-if="previewTarget.versionDesc">{{ previewTarget.versionDesc }}</span>
          <span>版本 ID {{ previewTarget.versionId }} · 快照 #{{ previewTarget.snapshotId }}</span>
          <span>
            {{ previewTarget.pictureName }}
            <template v-if="previewTarget.pictureBytes != null">
              （{{ formatAdminBytes(previewTarget.pictureBytes) }}）
            </template>
          </span>
        </div>
        <div v-if="previewLoading" class="map-preview-state">正在加载预览图…</div>
        <div v-else-if="previewError" class="admin-error map-preview-error">
          <AppIcon name="warn" :size="16" />
          <span>{{ previewError }}</span>
          <button type="button" class="admin-btn sm" @click="loadPreview">重试</button>
        </div>
        <div v-else-if="previewUrl" class="map-preview-stage">
          <img :src="previewUrl" :alt="`${previewTarget.title} 地图预览图`" />
        </div>
        <div v-else class="admin-empty">该版本没有预览图</div>
      </div>
      <template #footer>
        <a
          v-if="previewUrl && previewTarget"
          class="admin-btn"
          :href="previewUrl"
          :download="previewTarget.pictureName"
        >
          下载原图
        </a>
        <button type="button" class="admin-btn primary" @click="closePreview">关闭</button>
      </template>
    </AdminModal>
</template>
