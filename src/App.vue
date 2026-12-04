<script setup lang="ts">
import Toast from '@/components/shell/Toast.vue'
import UpdateBanner from '@/components/shell/UpdateBanner.vue'
</script>

<template>
  <div class="viewport">
    <!-- #app-frame 是弹层与轻提示的挂载点：它们要相对手机壳定位，不能被页面滚动容器裁剪 -->
    <div id="app-frame" class="app">
      <RouterView v-slot="{ Component }">
        <component :is="Component" />
      </RouterView>
      <Toast />
      <UpdateBanner />
    </div>
  </div>
</template>
