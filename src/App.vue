<script setup lang="ts">
import { pageTransition } from '@/utils/pageTransition'
import Toast from '@/components/shell/Toast.vue'
import UpdateBanner from '@/components/shell/UpdateBanner.vue'
</script>

<template>
  <div class="viewport">
    <!-- #app-frame 是弹层与轻提示的挂载点：它们要相对手机壳定位，不能被页面滚动容器裁剪 -->
    <div id="app-frame" class="app">
      <!--
        页面转场（2026-12）：由 router.afterEach 定方向，utils/pageTransition.ts 给出
        route-push / route-pop / route-tab。包一层 .route-view 是因为多数页面是多根
        （AppShell + 自己的 BottomSheet），fragment 根节点套不了 Transition。
      -->
      <div class="route-stage">
        <RouterView v-slot="{ Component, route: current }">
          <Transition :name="pageTransition">
            <div :key="current.path" class="route-view">
              <component :is="Component" />
            </div>
          </Transition>
        </RouterView>
      </div>
      <Toast />
      <UpdateBanner />
    </div>
  </div>
</template>
