<template>
  <!-- 共享顶栏实际高度，首页据此计算可用视口；抽屉模式下高度为 0。 -->
  <div
    class="min-h-[100dvh] max-w-full overflow-x-clip flex flex-col transition-colors duration-300"
    :style="{ '--app-navbar-height': `${navbarHeight}px` }"
  >
    <Navbar @resize="navbarHeight = $event" />
    <!-- Main content area -->
    <main class="flex-1 w-full relative flex flex-col">
      <router-view v-if="!suspended" />
      <ToastContainer />
      <!-- 新建分析的数量提醒：由路由守卫触发，入口不限于工作台页面，所以挂在全局。 -->
      <AnalysisLimitDialog />
    </main>
  </div>
</template>

<script setup lang="ts">
import { shallowRef, onBeforeUnmount } from 'vue'
import { useRoute } from 'vue-router'
import Navbar from './components/Navbar.vue'
import ToastContainer from '@/shared/components/ToastContainer.vue'
import AnalysisLimitDialog from '@/features/workspace/dashboard/components/AnalysisLimitDialog.vue'

// A history snapshot can retain the entire WASM heap. Tear down the
// workbench on pagehide and mount a fresh instance on history restoration.
const route = useRoute()
const suspended = shallowRef(false)
function hideWorkbench() {
  if (route.name === 'VizWorkbench') suspended.value = true
}
function restoreWorkbench() {
  suspended.value = false
}
window.addEventListener('pagehide', hideWorkbench)
window.addEventListener('pageshow', restoreWorkbench)
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', hideWorkbench)
  window.removeEventListener('pageshow', restoreWorkbench)
})

const navbarHeight = shallowRef(0)
</script>
