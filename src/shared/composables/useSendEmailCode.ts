import { computed, reactive, ref } from 'vue'
import { useCountdown, useSessionStorage } from '@vueuse/core'
import { sendEmailCode } from '@/shared/auth/authApi'
import { useToast } from '@/shared/composables/useToast'
import { getConfig } from '@/shared/config/runtimeConfig'
import { errorText } from '@/shared/utils/errorText'
import { t } from '@/i18n'

interface SendEmailCodeOptions {
  /** 记录已发送次数的 sessionStorage 键，刷新页面后仍然有效 */
  sessionKey: string
  purpose: 'register' | 'reset_password' | 'update'
  successMessage: () => string
}

/** 发送邮箱验证码：发送状态、重发倒计时和每个会话的次数上限 */
export function useSendEmailCode({ sessionKey, purpose, successMessage }: SendEmailCodeOptions) {
  const { showToast } = useToast()
  const { countdownSeconds, maxAttempts } = getConfig().verification
  const sending = ref(false)
  const { remaining: secondsLeft, isActive: isCounting, start } = useCountdown(countdownSeconds)
  const attempts = useSessionStorage(sessionKey, 0)
  const isExhausted = computed(() => attempts.value >= maxAttempts)

  /** 返回是否发送成功，失败原因已经提示过 */
  async function send(email: string): Promise<boolean> {
    if (isExhausted.value) {
      showToast(t('auth.code.exhausted'), 'error')
      return false
    }
    sending.value = true
    try {
      await sendEmailCode(email, purpose)
      attempts.value++
      start()
      showToast(successMessage(), 'success')
      return true
    } catch (error) {
      console.error('Send code error:', errorText(error))
      showToast(errorText(error) || t('auth.code.failed'), 'error')
      return false
    } finally {
      sending.value = false
    }
  }

  return reactive({ sending, secondsLeft, isCounting, isExhausted, send })
}

export type EmailCodeSender = ReturnType<typeof useSendEmailCode>
