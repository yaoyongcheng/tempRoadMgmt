<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ApiError } from '@/api/http'
import { fetchLiveMap } from '@/api/service'
import type { LiveMapVO } from '@/api/vo'
import { liveViewOf, EMPTY_LIVE_VIEW } from '@/utils/liveRoads'
import { roadLegends, vehicleLegends } from '@/utils/mapLegends'
import { onMapUpdated } from '@/utils/mapSync'
import { useMapStore } from '@/stores/map'
import { useMetaStore } from '@/stores/meta'
import { formatHm } from '@/utils/time'
import AppShell from '@/components/shell/AppShell.vue'
import SiteMapView from '@/components/map/SiteMapView.vue'
import DeviceShapeGlyph from '@/components/map/DeviceShapeGlyph.vue'

/**
 * 实时地图（替代原「投诉」页）
 *
 * 只回答一个问题：**此刻**哪些路被占了、哪些车马上要占道。
 *
 * 时间判定放在后端（GET /api/map/live 用服务器时间筛），页面只负责展示：
 *   - 命中的路段按幅别着色（全幅红 / 半幅黄），未命中的回到绿道本色；
 *   - 地图上方「全部占道 / 仅显示道路」两档 tab（与占道总图班次栏同款）：
 *     「全部占道」把此刻正在占道 + 30 分钟内即将占道的点位与气泡一起放出来，
 *     点位按车型画形状（□汽车吊 ○天泵 ◇随车吊 △地泵 ☆登高车 ◎其他），图例切成车型图例；
 *     「仅显示道路」只保留占道路段着色，点位 / 气泡收起，图例回到全幅 / 半幅 / 不占道；
 *   - 气泡副标题是倒计时：正在占道显示「剩余占道：3 时 25 分」，30 分钟内即将开始
 *     显示「即将占道：25 分」；「当前时刻」每分钟走一次，倒计时随之刷新；
 *   - 每 30 秒重取一次，跨过占道起止时刻时不需要手动刷新。
 *
 * 口径：后端只把「已通过场保审批（终审）」的单据算进来，待片区经理 / 待场保部
 * 的单据不会出现在图上 —— 现场按图施工，流程没走完的单据不能当占道事实。
 * 这一层前端不做二次过滤（前端拿不到状态池，也不该用本地规则重算）。
 *
 * 为什么不复用「占道总图」：总图是「某天某时段」的汇总，且列表接口对劳务账号
 * 只回自己的单据；实时地图要的是「现在、全部人」的占道情况，口径不同。
 */

const map = useMapStore()
const meta = useMetaStore()
let stopMapUpdated: (() => void) | null = null

const data = ref<LiveMapVO | null>(null)
const loading = ref(false)
const loadError = ref('')
/** 显示档位：「全部占道」= 路段 + 点位 + 气泡；「仅显示道路」= 只要路段着色 */
type LiveTab = 'all' | 'roads'
const LIVE_TABS: { id: LiveTab; label: string }[] = [
  { id: 'all', label: '全部占道' },
  { id: 'roads', label: '仅显示道路' },
]
/**
 * 所选档位存 localStorage：刷新页面 / 重新打开后仍停在原来那一档
 * （现场常用「仅显示道路」看路况，刷新一下弹回「全部占道」会挡住路段）。
 */
const LIVE_TAB_KEY = 'hz-occupy-live-tab-v1'
function readLiveTab(): LiveTab {
  try {
    const raw = localStorage.getItem(LIVE_TAB_KEY)
    return raw === 'roads' || raw === 'all' ? raw : 'all'
  } catch {
    return 'all'
  }
}
const tab = ref<LiveTab>(readLiveTab())
const tabIndex = computed(() => Math.max(0, LIVE_TABS.findIndex((item) => item.id === tab.value)))
watch(tab, (value) => {
  try {
    localStorage.setItem(LIVE_TAB_KEY, value)
  } catch {
    /* 隐私模式等写不进去时忽略，只影响刷新后的恢复 */
  }
})
/** 服务器时间：高亮与气泡都由后端算，页面上的「当前」也要跟着它，避免和手机时钟对不上 */
const now = ref(new Date())
/** 服务器时钟与本机时钟的差值：每分钟推进「当前时刻」时按它换算，倒计时不受手机时钟偏差影响 */
let clockOffset = 0
let timer = 0
let minuteTimer = 0
let requestSeq = 0

const view = computed(() => (data.value ? liveViewOf(data.value, now.value) : EMPTY_LIVE_VIEW))
/** 图例栏：读取 /api/meta 启用中的车辆图例与道路图例 */
const deviceLegends = computed(() => vehicleLegends())
const roadLegendItems = computed(() => roadLegends(false))

/** 顶部时刻：12-15 09:17（短横线日期，省宽度给后面的占道统计） */
const nowText = computed(() => {
  const d = now.value
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${formatHm(d)}`
})

/** 顶部占道概况：必须整行完整显示，字号随视口略缩（见 .live-now 的 clamp），不截断 */
const summaryText = computed(() => {
  const current = view.value
  if (!current.roadCount) return '此刻没有占道'
  const widths: string[] = []
  if (current.fullRoads) widths.push(`全幅${current.fullRoads}`)
  if (current.halfRoads) widths.push(`半幅${current.halfRoads}`)
  const detail = widths.length ? `（${widths.join('、')}）` : ''
  return `占道共${current.roadCount}条${detail}`
})

const markers = computed(() => (tab.value === 'all' ? view.value.markers : []))
const bubbles = computed(() => (tab.value === 'all' ? view.value.bubbles : []))

async function load(silent = false): Promise<void> {
  const seq = ++requestSeq
  if (!silent) loading.value = true
  loadError.value = ''
  try {
    const result = await fetchLiveMap()
    if (seq !== requestSeq) return
    // 管理台「立即更新地图」后快照时间会变：底图 / 道路要素与图例一起重拉，无需整页刷新
    if (result.mapUpdatedAt && result.mapUpdatedAt !== (map.output.updatedAt || '')) {
      await Promise.all([map.load(true), meta.load(true)])
      if (seq !== requestSeq) return
    }
    data.value = result
    // 后端把「现在」一起回传，页面上的时间、高亮与倒计时基准始终是同一个瞬间
    const serverNow = result.now ? new Date(result.now) : null
    if (serverNow && !Number.isNaN(serverNow.getTime())) {
      clockOffset = serverNow.getTime() - Date.now()
      now.value = serverNow
    } else {
      now.value = new Date(Date.now() + clockOffset)
    }
    scheduleMinuteTick()
  } catch (error) {
    if (seq !== requestSeq) return
    // 静默刷新失败时保留上一次的图，不要把已经显示的占道信息清空
    if (!silent) loadError.value = error instanceof ApiError ? error.message : '实时地图加载失败'
  } finally {
    if (seq === requestSeq && !silent) loading.value = false
  }
}

/** 按服务器校准后的时钟刷新「当前时刻」，倒计时随之重算 */
function refreshNow(): void {
  now.value = new Date(Date.now() + clockOffset)
}

/** 对齐到下一个整分钟再刷新，倒计时与顶部「当前 HH:mm」同拍跳变 */
function scheduleMinuteTick(): void {
  window.clearTimeout(minuteTimer)
  const clock = Date.now() + clockOffset
  const delay = 60_000 - (((clock % 60_000) + 60_000) % 60_000) + 20
  minuteTimer = window.setTimeout(() => {
    refreshNow()
    scheduleMinuteTick()
  }, delay)
}

/** 回到前台立刻重取：切到别的应用再回来，页面上的占道可能已经过期了 */
function onVisible(): void {
  if (document.visibilityState === 'visible') {
    refreshNow()
    void load(true)
  }
}

onMounted(() => {
  void load()
  timer = window.setInterval(() => void load(true), 30_000)
  scheduleMinuteTick()
  document.addEventListener('visibilitychange', onVisible)
  // 全站版本探测发现地图已更新时，立刻重取占道数据，按新道路要素渲染
  stopMapUpdated = onMapUpdated(() => void load(true))
})

onBeforeUnmount(() => {
  window.clearInterval(timer)
  window.clearTimeout(minuteTimer)
  document.removeEventListener('visibilitychange', onVisible)
  stopMapUpdated?.()
})

const emptyHint = computed(() => {
  if (loading.value) return ''
  // 没有占道时不再往地图中间贴提示：顶栏「此刻没有占道」已经说清楚了，
  // 地图保持绿道本色即可，这里只留给加载失败用。
  return loadError.value
})
</script>

<template>
  <AppShell title="实时地图" tab="live" flush bare>
    <div class="live-map">
      <p class="live-now">
        <span>当前 {{ nowText }}｜</span>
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

      <!-- 显示档位：替代原右上角「占道信息」按钮，样式与占道总图班次 tab 一致 -->
      <div
        class="overview-shifts live-tabs"
        role="tablist"
        aria-label="占道显示"
        :style="{ '--tab-count': LIVE_TABS.length, '--tab-index': tabIndex }"
      >
        <span class="shift-indicator" aria-hidden="true"></span>
        <button
          v-for="item in LIVE_TABS"
          :key="item.id"
          type="button"
          role="tab"
          :aria-selected="tab === item.id"
          :class="{ on: tab === item.id }"
          @click="tab = item.id"
        >
          {{ item.label }}
        </button>
      </div>

      <div class="map-stage live-stage">
        <SiteMapView
          :color-map="view.colors"
          :markers="markers"
          :point-bubbles="bubbles"
          :marker-draggable="false"
          bubble-mono
          interactive
          reset-align="left-top"
        />
        <p v-if="emptyHint" class="live-empty" role="status">{{ emptyHint }}</p>
        <!-- 「全部占道」按车辆图例（形状 + 各自颜色）；「仅显示道路」按道路图例（全幅 / 半幅 / 不占道） -->
        <div
          v-if="tab === 'all' && deviceLegends.length"
          class="vehicle-legend map-legend live-legend device-legend"
        >
          <span v-for="item in deviceLegends" :key="item.id ?? item.vehicleType">
            <DeviceShapeGlyph :shape="item.shape" :color="item.color" />
            {{ item.name }}
          </span>
        </div>
        <div
          v-else-if="tab !== 'all' && roadLegendItems.length"
          class="vehicle-legend map-legend live-legend"
        >
          <span v-for="item in roadLegendItems" :key="item.id ?? item.roadTone">
            <DeviceShapeGlyph :shape="item.shape" :color="item.color" />
            {{ item.name }}
          </span>
        </div>
      </div>
    </div>
  </AppShell>
</template>
