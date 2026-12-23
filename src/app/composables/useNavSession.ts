import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { useAuthStore } from '@/shared/auth/authStore'

/** 各导航形态共用的登录状态：viewer 用来过滤菜单项，logout 退出后回登录页 */
export function useNavSession() {
  const router = useRouter()
  const authStore = useAuthStore()
  const { user, isAdmin } = storeToRefs(authStore)
  const viewer = computed(() => ({ isAuthenticated: !!user.value, isAdmin: isAdmin.value }))

  async function logout() {
    await authStore.logout()
    router.push('/login')
  }

  return { user, viewer, logout }
}
