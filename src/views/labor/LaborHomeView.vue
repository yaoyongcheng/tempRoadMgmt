<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { AppStatus } from '@/types'
import { useMapStore } from '@/stores/map'
import { useAuthStore } from '@/stores/auth'
import { useOccupyStore } from '@/stores/occupy'
import { cardSearchText } from '@/utils/occupyView'
import AppShell from '@/components/shell/AppShell.vue'
import ApplyFields from '@/components/ui/ApplyFields.vue'
import StateView from '@/components/ui/StateView.vue'
import AppIcon from '@/components/ui/AppIcon.vue'

type TabId = 'ALL' | 'PENDING' | 'SITE_PENDING' | 'APPROVED' | 'REJECTED' | 'DRAFT'

/**
 * 筛选 Tab 与状态口径（与后端状态机一一对应，改文案时不要动这里的 id）：
 *   - 待审批 = PENDING：已提交，等片区经理审；
 *   - 预审批 = SITE_PENDING：片区经理已通过，等场保部终审；
 *   - 已审批 = APPROVED：场保部通过，最终结论；
 *   - 已驳回 = REJECTED、草稿 = DRAFT。
 * 状态只有这五种，「全部」不传 status（后端限定在五种合法状态内），
 * 因此「全部」的条数恒等于五档之和。
 */
const TABS: { id: TabId; label: string }[] = [
  { id: 'ALL', label: '全部' },
  { id: 'PENDING', label: '待审批' },
  { id: 'SITE_PENDING', label: '预审批' },
  { id: 'APPROVED', label: '已审批' },
  { id: 'REJECTED', label: '已驳回' },
  { id: 'DRAFT', label: '草稿' },
]

/** Tab → 后端状态过滤：一个 Tab 只查自己那一段状态，不再把两级待审混在一起 */
function statusesOf(id: TabId): AppStatus[] {
  return id === 'ALL' ? [] : [id]
}

/** 每页 10 条；滚动到列表末尾再取下一页 */
const PAGE_SIZE = 10

const map = useMapStore()
const auth = useAuthStore()
const occupy = useOccupyStore()
const router = useRouter()

const tab = ref<TabId>('ALL')
const keyword = ref('')

/**
 * 列表数据：接口只对劳务账号按 scope=MINE 收口到本人，管理人员不过滤（看全部）。
 * 这里再对劳务按 ownerId 做一次归属校验作为第二道防线——
 * 万一接口被绕过或缓存里混入别人的数据，也不会渲染出来。
 */
const mine = computed(() => {
  if (auth.isApprover) return occupy.summaries
  const uid = auth.profile.id
  if (!uid) return []
  return occupy.summaries.filter((app) => app.ownerId === uid)
})

/**
 * 搜索索引：每条单据拼一份「卡片上看得见的文本」——
 * 申请原因、申请时段、占道时间、占道信息（路名 + 每台车的车型/幅别/辆数/时间），外加单号。
 * 只在列表或地图数据变化时重算一次，输入关键字时不重复计算。
 */
const searchIndex = computed(() => {
  const index = new Map<string, string>()
  for (const app of mine.value) index.set(app.id, cardSearchText(app, map.features).toLowerCase())
  return index
})

const shown = computed(() => {
  const text = keyword.value.trim().toLowerCase()
  // tab 由后端 status 过滤（分页与页内数据同源），这里只做关键字模糊匹配
  if (!text) return mine.value
  return mine.value.filter((app) => (searchIndex.value.get(app.id) ?? '').includes(text))
})

/* ------------------------------ 滚动加载 ------------------------------ */

/** 单次触发最多补 3 页：防止搜索一个不存在的词时一口气把后面几十页全拉完 */
const MAX_PAGES_PER_CALL = 3

/** 列表底部的哨兵元素：进入视口就追加下一页 */
const sentinel = ref<HTMLElement | null>(null)
let observer: IntersectionObserver | null = null
let filling = false
let lastScrollAt = 0

/** 哨兵是否已到达视口下沿（留 120px 提前量，快到底就预取） */
function atBottom(): boolean {
  const el = sentinel.value
  if (!el) return false
  return el.getBoundingClientRect().top <= window.innerHeight + 120
}

/** 连续补页：最多 3 页；没补满 3 页且哨兵仍在视口内，等用户继续滚动再触发 */
async function fillMore(): Promise<void> {
  if (filling || occupy.loading) return
  filling = true
  try {
    let pages = 0
    while (pages < MAX_PAGES_PER_CALL && occupy.hasNext && !occupy.moreError && atBottom()) {
      await occupy.loadMore()
      pages += 1
      await nextTick()
    }
  } finally {
    filling = false
  }
}

/**
 * 滚动兜底：IO 只在交叉状态变化时回调，补满 3 页后哨兵仍停在视口内不会再有回调，
 * 所以再听一次滚动（scroll 不冒泡，用捕获阶段拿到 .page-scroll 的滚动）。
 */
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

/**
 * 首屏/重查：劳务固定 scope=MINE（当前账号），管理人员不传（按角色看全部），
 * 再叠加当前 tab 的状态过滤。
 */
function reload(): void {
  const statuses = statusesOf(tab.value)
  void occupy.loadListPaged(PAGE_SIZE, {
    ...(auth.isApprover ? {} : { scope: 'MINE' }),
    ...(statuses.length ? { status: statuses } : {}),
  })
}

// 切 tab 重新从第一页查，避免把不同状态的数据混在一个分页游标里
watch(tab, () => {
  void reload()
})

onMounted(() => {
  // 从详情返回时保留已加载的分页；写单据后列表会被刷成 100 条、或范围不对时重查
  const wantScope = auth.isApprover ? undefined : 'MINE'
  const wrongScope = occupy.listParams.scope !== wantScope
  if (!occupy.loaded || occupy.listSize !== PAGE_SIZE || wrongScope) void reload()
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
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
  window.removeEventListener('scroll', onScroll, { capture: true })
})

function openNew(): void {
  // 每次点「新建占道申请」都从空白表单开始：清掉上一次未提交的草稿，
  // 否则「占道位置」「占道时段」会带出历史值。编辑/查看流程不经过这里，不受影响。
  occupy.clearDraft()
  router.push('/labor/new')
}
</script>

<template>
  <AppShell title="占道申请" tab="home">
    <div class="home-list">
      <label class="list-search">
        <AppIcon name="search" :size="18" />
        <input v-model="keyword" placeholder="搜原因、时段、占道信息" enterkeyhint="search" />
      </label>

      <div class="tab-filter-row">
        <div class="status-pills">
          <button
            v-for="item in TABS"
            :key="item.id"
            type="button"
            :class="{ on: tab === item.id }"
            @click="tab = item.id"
          >
            {{ item.label }}
          </button>
        </div>
      </div>

      <StateView
        :loading="occupy.loading && !occupy.loaded"
        :error="occupy.error"
        :empty="
          shown.length === 0 && !occupy.loadingMore
            ? keyword.trim()
              ? '没有符合条件的申请'
              : '这个状态下还没有申请'
            : ''
        "
        :empty-sub="
          (tab === 'ALL' || tab === 'DRAFT') && !keyword.trim()
            ? '点右下角「新建占道申请」开始填写'
            : ''
        "
        @retry="reload"
      />

      <button
        v-for="app in occupy.error ? [] : shown"
        :key="app.id"
        type="button"
        class="apply-card"
        @click="router.push(`/labor/app/${app.id}`)"
      >
        <ApplyFields detailed :app="app" :features="map.features" />
      </button>

      <!-- 滚动加载哨兵：进入视口自动取下一页 -->
      <div ref="sentinel" class="list-more">
        <button v-if="occupy.moreError" type="button" class="list-more-retry" @click="retryMore">
          加载失败，点击重试
        </button>
        <span v-else-if="occupy.loadingMore">加载中…</span>
        <span v-else-if="keyword.trim() && shown.length">
          匹配 {{ shown.length }} 条<span v-if="occupy.hasNext"> · 上拉继续加载</span>
        </span>
        <span v-else-if="!keyword.trim() && !occupy.hasNext && mine.length">
          已显示全部 {{ occupy.listTotal }} 条
        </span>
        <span v-else-if="occupy.hasNext">上拉加载更多</span>
      </div>
    </div>

    <Teleport to="#app-frame">
      <button type="button" class="fab-apply" @click="openNew">+ 新建占道申请</button>
    </Teleport>
  </AppShell>
</template>
