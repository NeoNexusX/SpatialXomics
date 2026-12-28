import { useRoute, useRouter } from 'vue-router'
import { useTimeoutFn } from '@vueuse/core'

/** 注册或重置成功后回登录页。留 2 秒看成功提示；期间离开本页就不再跳 */
export function useReturnToLogin() {
  const route = useRoute()
  const router = useRouter()
  const { start } = useTimeoutFn(
    () => router.replace({ path: '/login', query: route.query }),
    2000,
    { immediate: false },
  )
  return start
}
