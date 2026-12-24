import { onBeforeUnmount, onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import { fetchMapVersion } from '@/api/service'
import { useAuthStore } from '@/stores/auth'
import { useMapStore } from '@/stores/map'
import { useMetaStore } from '@/stores/meta'
import { notifyMapUpdated } from '@/utils/mapSync'

/** 版本探测间隔：管理台点击「立即更新地图」后，移动端最迟一个周期内自动换上新的底图与道路 */
const POLL_INTERVAL = 5_000

/**
 * 移动端地图热更新：只轮询极轻量的 /api/map/version（主表 id + 同步时间），
 * 发现版本与当前加载的地图快照不一致时重拉 /api/map/site 与 /api/meta，并广播刷新事件。
 * 管理台页面自己不走该逻辑；页面不可见时暂停探测，回到前台立即补一次。
 */
export function useMapSyncWatch(): void {
  const route = useRoute()
  const auth = useAuthStore()
  const map = useMapStore()
  const meta = useMetaStore()

  let timer = 0
  let checking = false

  function shouldWatch(): boolean {
    return auth.authed && route.meta.admin !== true && !route.path.startsWith('/admin')
  }

  async function refresh(): Promise<void> {
    if (checking || !shouldWatch() || document.visibilityState !== 'visible') return
    checking = true
    try {
      const version = await fetchMapVersion()
      const latest = version?.updatedAt || ''
      if (!latest) return
      if (latest === (map.output.updatedAt || '')) return
      await Promise.all([map.load(true), meta.load(true)])
      notifyMapUpdated(latest)
    } catch {
      /* 版本探测失败静默处理，不影响当前页面展示 */
    } finally {
      checking = false
    }
  }

  function stop(): void {
    if (timer) {
      window.clearInterval(timer)
      timer = 0
    }
  }

  function schedule(): void {
    stop()
    timer = window.setInterval(() => void refresh(), POLL_INTERVAL)
  }

  function onVisible(): void {
    if (document.visibilityState === 'visible') void refresh()
  }

  onMounted(() => {
    schedule()
    document.addEventListener('visibilitychange', onVisible)
    void refresh()
  })

  onBeforeUnmount(() => {
    stop()
    document.removeEventListener('visibilitychange', onVisible)
  })

  // 登录状态或路由变化后重新对齐：进入移动端立即探测，切到管理台则暂停
  watch(
    () => [auth.authed, route.path, route.meta.admin],
    () => {
      if (shouldWatch()) {
        schedule()
        void refresh()
      } else {
        stop()
      }
    },
  )
}
