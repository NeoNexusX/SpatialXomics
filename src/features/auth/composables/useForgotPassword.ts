import { reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useTimeoutFn } from '@vueuse/core'
import { t } from '@/i18n'
import { resetPassword } from '@/shared/auth/authApi'
import { useSendEmailCode } from '@/shared/composables/useSendEmailCode'
import { useToast } from '@/shared/composables/useToast'
import { SESSION_KEYS } from '@/shared/config'
import { errorText } from '@/shared/utils/errorText'
import {
  CODE_RULE,
  CONFIRM_PASSWORD_RULE,
  EMAIL_RULE,
  PASSWORD_RULE,
} from '../constants/validationRules'
import { useFormValidation } from './useFormValidation'

/** 忘记密码：先发验证码到邮箱，再填验证码和新密码 */
export function useForgotPassword() {
  const route = useRoute()
  const router = useRouter()
  const { showToast } = useToast()
  const codeSender = useSendEmailCode({
    sessionKey: SESSION_KEYS.forgotPasswordCodeAttempts,
    purpose: 'reset_password',
    successMessage: () => t('auth.code.sentCheckEmail'),
  })

  const form = reactive({ email: '', verify_code: '', password: '', confirm_password: '' })
  const { field, validate } = useFormValidation(form, {
    email: EMAIL_RULE,
    verify_code: CODE_RULE,
    password: PASSWORD_RULE,
    confirm_password: CONFIRM_PASSWORD_RULE,
  })
  const step = ref<'email' | 'reset'>('email')
  const submitting = ref(false)
  // 留点时间看成功提示；期间离开本页就不再跳
  const { start: goToLogin } = useTimeoutFn(
    () => router.replace({ path: '/login', query: route.query }),
    2000,
    { immediate: false },
  )

  async function sendCode() {
    if (!validate(['email'])) {
      showToast(t('auth.toast.enterValidEmail'), 'error')
      return
    }
    if (await codeSender.send(form.email)) step.value = 'reset'
  }

  async function submit() {
    if (!validate()) {
      showToast(t('auth.toast.fixErrorsBeforeSubmit'), 'error')
      return
    }
    submitting.value = true
    try {
      await resetPassword({
        email: form.email,
        verify_code: form.verify_code,
        new_password: form.password,
      })
      showToast(t('auth.toast.resetSuccess'), 'success')
      goToLogin()
    } catch (error) {
      console.error('Reset password error:', errorText(error))
      showToast(errorText(error) || t('auth.toast.resetFailed'), 'error')
    } finally {
      submitting.value = false
    }
  }

  return { form, field, step, codeSender, sendCode, submitting, submit }
}
