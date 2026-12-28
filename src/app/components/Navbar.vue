<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import FloatingAgent from '@/features/agent/components/FloatingAgent.vue'
import { useAuthStore } from '@/shared/auth/authStore'
import { SESSION_KEYS } from '@/shared/config'
import { resolveNavMode } from '@/shared/config/runtimeConfig'
import NavDrawer from './NavDrawer.vue'
import NavFab from './NavFab.vue'
import PageNavbar from './PageNavbar.vue'

const emit = defineEmits<{ resize: [height: number] }>()
const route = useRoute()
const authStore = useAuthStore()

const mode = computed(() => resolveNavMode(route.path))
const drawerOpen = ref(false)
const showAI = ref(false)

onMounted(() => {
  if (!authStore.user) void authStore.fetchUser()
})

// 刚登录后跳到抽屉形态的页面时自动展开；navbar 形态没有抽屉，只清掉标记
watch(
  () => route.path,
  () => {
    if (!sessionStorage.getItem(SESSION_KEYS.justLoggedIn)) return
    sessionStorage.removeItem(SESSION_KEYS.justLoggedIn)
    if (mode.value === 'drawer') drawerOpen.value = true
  },
)
</script>

<template>
  <!-- 统一导航：按当前路由选择形态（config.json 的 nav.mode + nav.modeByPath）。
       navbar 形态渲染顶栏；drawer 形态渲染左侧抽屉 + 右下角 FAB；none 什么都不渲染。 -->
  <PageNavbar v-if="mode === 'navbar'" @resize="emit('resize', $event)" />
  <template v-else-if="mode === 'drawer'">
    <NavDrawer v-model:open="drawerOpen" />
    <NavFab v-model:open="drawerOpen" @toggle-ai="showAI = !showAI" />
  </template>
  <FloatingAgent v-model:show="showAI" />
</template>
