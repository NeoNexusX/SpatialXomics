import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/shared/auth/authStore'
import { login as loginApi } from '@/shared/auth/authApi'
import { landingPath } from '@/shared/auth/loginRedirect'
import { SESSION_KEYS } from '@/shared/config'
import { useToast } from '@/shared/composables/useToast'
import { errorText } from '@/shared/utils/errorText'
import { t } from '@/i18n'

export function useLoginForm() {
  // External composables
  const { showToast } = useToast()
  const route = useRoute()
  const router = useRouter()
  const authStore = useAuthStore()

  // State
  const username = ref('')
  const password = ref('')
  const isLoading = ref(false)

  // Methods
  const login = async () => {
    if (!username.value || !password.value) {
      showToast(t('auth.toast.missingCredentials'), 'warning')
      return
    }

    isLoading.value = true
    try {
      const { access_token } = await loginApi({
        username: username.value,
        password: password.value,
      })
      if (!access_token) throw new Error(t('auth.toast.invalidToken'))

      // Await login(): authStore.login internally awaits fetchUser(), so the
      // navbar renders with auth.user already populated instead of racing it
      // with a second GET /user.
      await authStore.login(access_token)
      // login() resolved -> token survived the profile fetch (a 401 would have
      // cleared it and bounced to /login via the http interceptor).
      sessionStorage.setItem(SESSION_KEYS.justLoggedIn, '1')
      showToast(t('auth.toast.loginSuccess'), 'success')
      router.push(landingPath(route.query))
    } catch (error) {
      // 不打印 error：它的 config 里带着密码
      showToast(errorText(error), 'error')
    } finally {
      isLoading.value = false
    }
  }

  return {
    username,
    password,
    isLoading,
    login,
  }
}
