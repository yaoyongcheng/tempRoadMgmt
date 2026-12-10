<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ApiError } from '@/api/http'
import { fetchLiveMap } from '@/api/service'
import type { LiveMapVO } from '@/api/vo'
import { liveViewOf, EMPTY_LIVE_VIEW } from '@/utils/liveRoads'
import { formatCnDateTime } from '@/utils/time'
import { ROAD_HEX } from '@/types'
import AppShell from '@/components/shell/AppShell.vue'
import SiteMapView from '@/components/map/SiteMapView.vue'

/**
 * 实时地图（替代原「投诉」页）
 *
 * 只回答一个问题：**此刻**哪些路被占了。
 *
 * 时间判定放在后端（GET /api/map/live 用服务器时间筛），页面只负责展示：
 *   - 命中的路段按幅别着色（全幅红 / 半幅黄），未命中的回到绿道本色；
 *   - 右上角「占道信息」默认收起，点开后把这一刻**全部**占道点位与气泡一起放出来，
 *     避免一进页面地图就被气泡糊满；
 *   - 每 30 秒重取一次，跨过占道起止时刻时不需要手动刷新。
 *
 * 口径：后端只把「已通过场保审批（终审）」的单据算进来，待片区经理 / 待场保部
 * 的单据不会出现在图上 —— 现场按图施工，流程没走完的单据不能当占道事实。
 * 这一层前端不做二次过滤（前端拿不到状态池，也不该用本地规则重算）。
 *
 * 为什么不复用「占道总图」：总图是「某天某时段」的汇总，且列表接口对劳务账号
 * 只回自己的单据；实时地图要的是「现在、全部人」的占道情况，口径不同。
 */

const data = ref<LiveMapVO | null>(null)
const loading = ref(false)
const loadError = ref('')
/** 点开「占道信息」后才放出点位与气泡 */
const showPoints = ref(false)
/** 服务器时间：高亮与气泡都由后端算，页面上的「当前」也要跟着它，避免和手机时钟对不上 */
const now = ref(new Date())
let timer = 0
let requestSeq = 0

const view = computed(() => (data.value ? liveViewOf(data.value) : EMPTY_LIVE_VIEW))

const nowText = computed(() => formatCnDateTime(now.value))

const summaryText = computed(() => {
  const current = view.value
  if (!current.roadCount) return '此刻没有占道'
  const parts = [`${current.roadCount} 条路段占道`]
  if (current.fullRoads) parts.push(`全幅 ${current.fullRoads}`)
  if (current.halfRoads) parts.push(`半幅 ${current.halfRoads}`)
  return parts.join(' · ')
})

const pointCount = computed(() => view.value.rows.length)

/** 只有可交互地图才吃手势；占道信息开关直接叠在地图上，自己拦掉指针事件 */
const markers = computed(() => (showPoints.value ? view.value.markers : []))
const bubbles = computed(() => (showPoints.value ? view.value.bubbles : []))

async function load(silent = false): Promise<void> {
  const seq = ++requestSeq
  if (!silent) loading.value = true
  loadError.value = ''
  try {
    const result = await fetchLiveMap()
    if (seq !== requestSeq) return
    data.value = result
    // 后端把「现在」一起回传，页面上的时间与高亮时刻始终是同一个瞬间
    const serverNow = result.now ? new Date(result.now) : null
    now.value = serverNow && !Number.isNaN(serverNow.getTime()) ? serverNow : new Date()
  } catch (error) {
    if (seq !== requestSeq) return
    // 静默刷新失败时保留上一次的图，不要把已经显示的占道信息清空
    if (!silent) loadError.value = error instanceof ApiError ? error.message : '实时地图加载失败'
  } finally {
    if (seq === requestSeq && !silent) loading.value = false
  }
}

function togglePoints(): void {
  showPoints.value = !showPoints.value
  if (showPoints.value && !data.value) void load()
}

/** 回到前台立刻重取：切到别的应用再回来，页面上的占道可能已经过期了 */
function onVisible(): void {
  if (document.visibilityState === 'visible') void load(true)
}

onMounted(() => {
  void load()
  timer = window.setInterval(() => void load(true), 30_000)
  document.addEventListener('visibilitychange', onVisible)
})

onBeforeUnmount(() => {
  window.clearInterval(timer)
  document.removeEventListener('visibilitychange', onVisible)
})

/** 点位全部消失（时刻跨过结束时间）时收起气泡，避免留下空的「占道信息」态 */
watch(pointCount, (count) => {
  if (!count) showPoints.value = false
})

const emptyHint = computed(() => {
  if (loading.value) return ''
  if (loadError.value) return loadError.value
  if (!view.value.roadCount) return '此刻没有已终审的占道，地图显示绿道本色'
  return ''
})
</script>

<template>
  <AppShell title="实时地图" tab="live" flush bare>
    <div class="live-map">
      <p class="live-now">
        <span>当前 {{ nowText }}</span>
        <b :class="{ free: !view.roadCount }">{{ summaryText }}</b>
        <button
          type="button"
          class="live-sync"
          :disabled="loading"
          :aria-label="loading ? '刷新中' : '刷新占道信息'"
          @click="load()"
        >
          {{ loading ? '刷新中…' : '刷新' }}
        </button>
      </p>

      <div class="map-stage live-stage">
        <SiteMapView
          :color-map="view.colors"
          :markers="markers"
          :point-bubbles="bubbles"
          :marker-draggable="false"
          interactive
          reset-align="left-top"
        />
        <button
          type="button"
          class="live-pin"
          :class="{ on: showPoints }"
          :aria-pressed="showPoints"
          :disabled="!pointCount"
          @click="togglePoints"
        >
          {{ showPoints ? '收起占道信息' : '占道信息' }}
          <i v-if="pointCount">{{ pointCount }}</i>
        </button>
        <p v-if="emptyHint" class="live-empty" role="status">{{ emptyHint }}</p>
        <!-- 图例按设计稿：浮在地图底边、圆点色标，只留幅别三项（车型图例不在这个页面） -->
        <div class="vehicle-legend map-legend live-legend">
          <span><i :style="{ background: ROAD_HEX.full }" />全幅</span>
          <span><i :style="{ background: ROAD_HEX.half }" />半幅</span>
          <span><i :style="{ background: ROAD_HEX.free }" />不占道</span>
        </div>
      </div>
    </div>
  </AppShell>
</template>
