<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { pageTransition } from '@/utils/pageTransition'
import Toast from '@/components/shell/Toast.vue'
import UpdateBanner from '@/components/shell/UpdateBanner.vue'
import PdfPreviewOverlay from '@/components/shell/PdfPreviewOverlay.vue'
import { useMapSyncWatch } from '@/composables/useMapSyncWatch'

const route = useRoute()
// 移动端全站探测地图快照版本：管理台「立即更新地图」后自动换上新的底图与道路要素
useMapSyncWatch()
/** 管理台页面在桌面宽屏下铺满浏览器窗口，不走移动端手机壳宽度限制 */
const adminMode = computed(() => route.meta.admin === true)
</script>

<template>
  <div class="viewport" :class="{ 'is-admin': adminMode }">
    <!-- #app-frame 是弹层与轻提示的挂载点：它们要相对手机壳定位，不能被页面滚动容器裁剪 -->
    <div id="app-frame" class="app" :class="{ 'is-admin': adminMode }">
      <!--
        页面转场（2026-12）：由 router.afterEach 定方向，utils/pageTransition.ts 给出
        route-push / route-pop / route-tab。包一层 .route-view 是因为多数页面是多根
        （AppShell + 自己的 BottomSheet），fragment 根节点套不了 Transition。
      -->
      <div class="route-stage">
        <!--
          管理台使用共享外壳（AdminShellView）：切页只替换内容区，不套整页转场。
          若仍套 Transition，route-none 也会先让新旧两页同时留在文档流里一帧，
          把左栏与内容各挤一半高度，看起来就是菜单闪到下面 / 页面闪出别的页面。
        -->
        <RouterView v-if="adminMode" key="admin" v-slot="{ Component }">
          <div class="route-view">
            <component :is="Component" />
          </div>
        </RouterView>
        <RouterView v-else key="biz" v-slot="{ Component, route: current }">
          <Transition :name="pageTransition">
            <div :key="current.path" class="route-view">
              <component :is="Component" />
            </div>
          </Transition>
        </RouterView>
      </div>
      <!-- 导出的 PDF 全屏预览：自带的打印图层会 Teleport 到 body，不占应用布局 -->
      <PdfPreviewOverlay />
      <Toast />
      <UpdateBanner />
    </div>
  </div>
</template>
