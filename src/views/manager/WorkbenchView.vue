<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useMapStore } from '@/stores/map'
import { useOccupyStore } from '@/stores/occupy'
import { useAuthStore } from '@/stores/auth'
import { useListViewStore, type ListViewSnapshot } from '@/stores/listView'
import type { AppStatus } from '@/types'
import { queryKey } from '@/utils/listQuery'
import type { ListParams } from '@/api/service'
import AppShell from '@/components/shell/AppShell.vue'
import ApplyFields from '@/components/ui/ApplyFields.vue'
import AppIcon from '@/components/ui/AppIcon.vue'
import StateView from '@/components/ui/StateView.vue'

type Tab = 'all' | 'pending' | 'rejected' | 'approved'

const TABS: { id: Tab; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'pending', label: '待审批' },
  { id: 'rejected', label: '已驳回' },
  { id: 'approved', label: '已审批' },
]

/** 每页 10 条；滑到列表末尾再取下一页（与劳务端「占道申请」同一套分页口径） */
const PAGE_SIZE = 10

const map = useMapStore()
const occupy = useOccupyStore()
const auth = useAuthStore()
const router = useRouter()
const listView = useListViewStore()

/** 本列表的现场编号（用于跨路由保存/还原） */
const LIST_ID = 'manager-workbench' as const

/**
 * 从详情页返回时还原现场：档位、搜索词、滚动位置都按进详情前那一刻恢复。
 * 现场是同步读的，必须在 setup 阶段就把 tab / keyword 初始化好——等 onMounted
 * 再赋值会先按默认档位发一次请求，白闪一下还多打一个接口。
 */
const restored: ListViewSnapshot | null = listView.get(LIST_ID)

const tab = ref<Tab>(((restored?.tab as Tab) || 'all') as Tab)
const keyword = ref(restored?.keyword ?? '')

/**
 * 当前账号要处理的那一级：片区经理看「待审批」（PENDING），场保部看「预审批」（SITE_PENDING）。
 * 这是产品既定口径，两边共用同一个页面、只换这一级状态；分页查询也按这个状态下发，
 * 保证「本页 10 条」与「待审批总数」是同一批数据。
 */
const myPending = computed<AppStatus>(() => (auth.isAreaManager ? 'PENDING' : 'SITE_PENDING'))

const pending = computed(
  () =>
    occupy.workbench?.pendingCount ??
    occupy.apps.filter((app) => app.status === myPending.value).length,
)
const conflictCount = computed(
  () =>
    occupy.workbench?.conflictCount ??
    occupy.apps.filter((app) => app.status === myPending.value && app.conflict).length,
)

/**
 * 「全部」包含的四种状态：待审批 / 预审批 / 已审批 / 已驳回。
 *
 * 不含草稿——草稿是劳务端还没提交的私货，审批人本来就不该在列表里看到；
 * 这里显式写死四种状态，而不是不传 status，好处是列表口径不依赖后端的默认值，
 * 「全部」的条数天然等于各分档之和。
 */
const ALL_STATUSES: AppStatus[] = ['PENDING', 'SITE_PENDING', 'APPROVED', 'REJECTED']

/**
 * Tab → 后端状态过滤。两个角色共用一张页面，但归类规则不同，且各自都要「不重不漏」：
 *
 *   片区经理：全部 = 待审批 + 已驳回 + 预审批 + 已审批
 *             待审批 = PENDING
 *             已驳回 = REJECTED
 *             已审批 = SITE_PENDING + APPROVED（他批过的单子在等场保部，算「已审批」）
 *             → 三个分档之和 = 全部
 *
 *   场保部：  待审批 = SITE_PENDING
 *             已驳回 = REJECTED
 *             已审批 = APPROVED
 *             全部   = 上述三种 + PENDING（片区经理还没批的那批，场保部也能看到）
 */
const statuses = computed<AppStatus[]>(() => {
  if (tab.value === 'pending') return [myPending.value]
  if (tab.value === 'rejected') return ['REJECTED']
  if (tab.value === 'approved') return auth.isAreaManager ? ['SITE_PENDING', 'APPROVED'] : ['APPROVED']
  return ALL_STATUSES
})

/** 待审批数量写进 Tab 文案（设计稿：待审批（N）），其余 Tab 不带数字 */
const tabs = computed(() =>
  TABS.map((item) => ({
    ...item,
    label: item.id === 'pending' ? `${item.label}（${pending.value}）` : item.label,
  })),
)

/** 查询条件全部下发给后端：状态、关键字与排序都参与分页，翻页结果才连续 */
function query(): ListParams {
  const result: ListParams = {}
  if (statuses.value.length) result.status = statuses.value
  const needle = keyword.value.trim()
  if (needle) result.keyword = needle
  // 待审批按提交先后排，先来的先处理；其余按更新时间倒序
  if (tab.value === 'pending') result.sort = 'SUBMIT_ASC'
  return result
}

function reload(): Promise<void> {
  return occupy.loadListPaged(PAGE_SIZE, query())
}

/**
 * 当前搜索条件（档位 + 关键字 + 排序）的口径指纹。
 *
 * 搜索是 300ms 防抖的，从「改完关键字」到「重查返回」之间，列表里装的仍是上一轮
 * 条件的数据，而 `listParams` 也要等重查成功才更新。这段时间若触底续页，就会拿
 * 旧关键字的下一页去查、并入当前列表，出现搜索词之外的单据。
 * 所以续页前先比对：页面现算的口径 === 列表实际生效的口径，才允许续页。
 */
const activeKey = computed(() => queryKey(query()))

/**
 * 列表还没切到当前搜索条件（关键字防抖中 / 重查在途）。
 *
 * 屏幕上这批卡片属于「上一次的条件」，不管是上一轮搜索结果还是默认列表，
 * 都不是用户此刻要的东西，一律不渲染——否则就出现「搜了个不存在的词，列表还是满的」。
 */
const staleQuery = computed(() => activeKey.value !== occupy.listKey)

/** 实际渲染的卡片：出错或口径未切换时一律空列表 */
const cards = computed(() => (occupy.error || staleQuery.value ? [] : occupy.apps))

/* ------------------------------ 滚动加载 ------------------------------ */

/** 单次触发最多补 3 页，防止一口气把后面几十页全拉完 */
const MAX_PAGES_PER_CALL = 3

const sentinel = ref<HTMLElement | null>(null)
let observer: IntersectionObserver | null = null
let filling = false
let lastScrollAt = 0
let kwTimer = 0

function atBottom(): boolean {
  const el = sentinel.value
  if (!el) return false
  return el.getBoundingClientRect().top <= window.innerHeight + 120
}

async function fillMore(): Promise<void> {
  if (filling || occupy.loading) return
  // 口径还没切过来（改了关键字 / 切了档，重查在途）：这次先不续页，等重查落地再说
  if (activeKey.value !== occupy.listKey) return
  filling = true
  try {
    let pages = 0
    while (pages < MAX_PAGES_PER_CALL && occupy.hasNext && !occupy.moreError && atBottom()) {
      await occupy.loadMore(activeKey.value)
      pages += 1
      await nextTick()
    }
  } finally {
    filling = false
  }
}

/** 滚动兜底：哨兵停在视口内时 IO 不会再次回调，这里按滚动再触发一次 */
function onScroll(): void {
  const now = Date.now()
  if (now - lastScrollAt < 200) return
  if (!atBottom()) return
  lastScrollAt = now
  void fillMore()
}

function retryMore(): void {
  occupy.moreError = ''
  void fillMore()
}

/* --------------------------- 进详情 / 回来还原 --------------------------- */

/** 列表真正滚动的容器（AppShell 的 .page-scroll，不是 window） */
function scrollBox(): HTMLElement | null {
  return document.querySelector('.page-scroll')
}

function cardOf(id: string): HTMLElement | null {
  return document.querySelector(`.apply-card[data-id="${id}"]`)
}

/** 进详情前存现场：档位、搜索词、锚点单与其相对视口的位置 */
function openDetail(app: { id: string }, event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const box = scrollBox()
  if (el && box) {
    listView.save(LIST_ID, {
      tab: tab.value,
      keyword: keyword.value,
      anchorId: app.id,
      anchorOffset: el.getBoundingClientRect().top - box.getBoundingClientRect().top,
      scrollTop: box.scrollTop,
    })
  }
  void router.push(`/manager/app/${app.id}`)
}

/**
 * 还原现场。
 *
 * 分两种数据状态：
 *   - 列表数据还在内存里（返回时口径未变，没重查）：卡片已经在 DOM 里，直接定位；
 *   - 数据被重载过（审批完一单后列表会整体刷新，只剩第一页）：按锚点继续往后翻，
 *     直到那一单出现或翻完，再定位。
 * 定位用「锚点相对视口的位置」反算 scrollTop，而不是直接用旧的 scrollTop——
 * 单据状态变化会改变卡片高度，前面也可能增减单据，直接套旧值会偏。
 */
let restoreSeq = 0

async function restorePosition(snap: ListViewSnapshot): Promise<void> {
  const seq = ++restoreSeq
  await nextTick()
  let card = cardOf(snap.anchorId)
  let guard = 0
  while (!card && occupy.hasNext && guard < 20 && seq === restoreSeq) {
    await occupy.loadMore(activeKey.value)
    await nextTick()
    card = cardOf(snap.anchorId)
    guard += 1
  }
  if (seq !== restoreSeq) return
  const box = scrollBox()
  if (!box) return
  if (card) {
    const top = card.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
    box.scrollTop = Math.max(0, top - snap.anchorOffset)
    flashCard(card)
    return
  }
  // 锚点单据已不在列表里（被取消 / 改了状态 / 换了筛选）：至少回到原来的滚动深度，不跳回顶部
  if (snap.scrollTop > 0) {
    box.scrollTop = Math.min(snap.scrollTop, Math.max(0, box.scrollHeight - box.clientHeight))
  }
}

/** 短暂描一圈边，告诉用户「就是这一单」，1.2s 后自动消失 */
function flashCard(card: HTMLElement): void {
  card.classList.add('is-returned')
  window.setTimeout(() => card.classList.remove('is-returned'), 1200)
}

// 切 Tab 从第一页重查，避免把不同筛选条件的数据混进同一个分页游标
watch(tab, () => {
  void reload()
})

// 关键字输入防抖 300ms，每次重查都回到第一页
watch(keyword, () => {
  window.clearTimeout(kwTimer)
  kwTimer = window.setTimeout(() => void reload(), 300)
})

onMounted(async () => {
  if (typeof IntersectionObserver === 'function') {
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void fillMore()
      },
      { rootMargin: '0px 0px 160px 0px' },
    )
    if (sentinel.value) observer.observe(sentinel.value)
  }
  window.addEventListener('scroll', onScroll, { capture: true, passive: true })
  void occupy.loadWorkbench()

  /*
   * 返回时不重查：内存里的列表就是用同一套条件（档位 + 关键字 + 排序 + 每页条数）
   * 查出来的，再打一次接口只会让列表闪一下、把已经续出来的页丢掉。
   * 条件不一致（刚审批完被刷成了 100 条 / 换了账号）才重查，重查后再按锚点定位。
   */
  const sameQuery =
    occupy.loaded && occupy.listSize === PAGE_SIZE && occupy.listKey === activeKey.value
  if (!sameQuery) await reload()
  if (restored) await restorePosition(restored)
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
  window.clearTimeout(kwTimer)
  window.removeEventListener('scroll', onScroll, { capture: true })
})

const emptyText = computed(() => {
  if (keyword.value.trim()) return '没有符合条件的申请'
  if (tab.value === 'pending') return '没有待审批单据'
  if (tab.value === 'rejected') return '没有已驳回单据'
  if (tab.value === 'approved') return '没有已审批单据'
  return '没有申请'
})
</script>

<template>
  <AppShell title="占道审批" tab="work">
    <label class="list-search">
      <AppIcon name="search" :size="18" />
      <input v-model="keyword" placeholder="请输入关键字" />
    </label>

    <div class="tab-filter-row">
      <div class="status-pills">
        <button
          v-for="item in tabs"
          :key="item.id"
          type="button"
          :class="tab === item.id ? 'on' : ''"
          @click="tab = item.id"
        >
          {{ item.label }}
        </button>
      </div>
    </div>

    <button
      v-if="conflictCount > 0 && auth.isManager"
      type="button"
      class="banner purple link-banner"
      @click="router.push('/manager/meeting')"
    >
      有 {{ conflictCount }} 张申请存在路段时段重叠，进入次日协调会统一处理
    </button>

    <button
      v-for="app in cards"
      :key="app.id"
      :data-id="app.id"
      type="button"
      class="apply-card"
      @click="openDetail(app, $event)"
    >
      <ApplyFields
        detailed
        unit
        :app="app"
        :features="map.features"
        :conflict="app.status === myPending && app.conflict"
      />
    </button>

    <StateView
      :loading="(occupy.loading && !occupy.loaded) || (staleQuery && !occupy.error)"
      :error="occupy.error"
      :empty="!staleQuery && cards.length === 0 ? emptyText : ''"
      @retry="reload"
    />

    <!-- 滚动加载哨兵：进入视口自动取下一页 -->
    <div ref="sentinel" class="list-more">
      <template v-if="!staleQuery">
        <button v-if="occupy.moreError" type="button" class="list-more-retry" @click="retryMore">
          加载失败，点击重试
        </button>
        <span v-else-if="occupy.loadingMore">加载中…</span>
        <span v-else-if="occupy.apps.length && !occupy.hasNext">
          已显示全部 {{ occupy.listTotal }} 条
        </span>
        <span v-else-if="occupy.hasNext">上拉加载更多</span>
      </template>
    </div>

    <template #right>
      <button
        v-if="auth.isManager"
        type="button"
        class="topbar-btn"
        @click="router.push('/manager/meeting')"
      >
        协调会
      </button>
    </template>
  </AppShell>
</template>
