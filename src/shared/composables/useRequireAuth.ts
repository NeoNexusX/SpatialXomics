import { useRoute, useRouter } from 'vue-router'
import { t } from '@/i18n'
import { useAuthStore } from '@/shared/auth/authStore'
import { loginRoute } from '@/shared/auth/loginRedirect'
import { useToast } from './useToast'

/** 需要登录的操作：没登录就提示并跳到登录页，登录后回到当前页。返回是否可以继续 */
export function useRequireAuth() {
  const route = useRoute()
  const router = useRouter()
  const auth = useAuthStore()
  const { showToast } = useToast()

  function requireAuth(): boolean {
    if (auth.token) return true
    showToast(t('auth.toast.loginRequired'), 'warning')
    router.push(loginRoute(route.fullPath))
    return false
  }

  return { requireAuth }
}
