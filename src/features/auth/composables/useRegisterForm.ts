import { computed, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useTimeoutFn } from '@vueuse/core'
import { t } from '@/i18n'
import { usrSignupApi } from '@/shared/auth/authApi'
import { useSendEmailCode } from '@/shared/composables/useSendEmailCode'
import { useToast } from '@/shared/composables/useToast'
import { SESSION_KEYS } from '@/shared/config'
import { errorText } from '@/shared/utils/errorText'
import { getRegionOptions } from '@/shared/utils/regionOptions'
import {
  CODE_RULE,
  CONFIRM_PASSWORD_RULE,
  EMAIL_RULE,
  PASSWORD_RULE,
} from '../constants/validationRules'
import { useFormValidation, type FieldRule } from './useFormValidation'

const EMPTY_FORM = {
  username: '',
  email: '',
  password: '',
  confirm_password: '',
  verify_code: '',
  institution: '',
  position: '',
  research_field: '',
  region: '',
  orcid: '',
  homepage: '',
}

const RULES: Record<keyof typeof EMPTY_FORM, FieldRule> = {
  username: {
    required: () => t('auth.validation.usernameRequired'),
    pattern: /^[A-Za-z0-9_\-]{3,30}$/,
    invalid: () => t('auth.validation.usernameInvalid'),
  },
  email: EMAIL_RULE,
  password: PASSWORD_RULE,
  confirm_password: CONFIRM_PASSWORD_RULE,
  verify_code: CODE_RULE,
  institution: {
    required: () => t('auth.validation.institutionRequired'),
    pattern: /^.{5,100}$/,
    invalid: () => t('auth.validation.institutionInvalid'),
  },
  position: { required: () => t('auth.validation.positionRequired') },
  research_field: { required: () => t('auth.validation.researchFieldRequired') },
  region: { required: () => t('auth.validation.regionRequired') },
  orcid: {
    pattern: /^\d{4}-\d{4}-\d{4}-\d{3}[0-9X]$/,
    invalid: () => t('auth.validation.orcidInvalid'),
  },
  // 与后端一致：必须带 http(s)://
  homepage: { pattern: /^https?:\/\/\S+$/, invalid: () => t('auth.validation.urlInvalid') },
}

export function useRegisterForm() {
  const route = useRoute()
  const router = useRouter()
  const { showToast } = useToast()
  const codeSender = useSendEmailCode({
    sessionKey: SESSION_KEYS.registerCodeAttempts,
    purpose: 'register',
    successMessage: () => t('auth.code.sent'),
  })

  const form = reactive({ ...EMPTY_FORM })
  const { field, validate } = useFormValidation(form, RULES)
  const submitting = ref(false)
  // 留点时间看成功提示；期间离开本页就不再跳
  const { start: goToLogin } = useTimeoutFn(
    () => router.replace({ path: '/login', query: route.query }),
    2000,
    { immediate: false },
  )

  // 国家名随界面语言变化；提交的始终是 ISO 代码，切语言不会丢失已选值
  const regionOptions = computed(() => getRegionOptions())

  function sendCode() {
    if (validate(['username', 'email', 'password', 'confirm_password'])) {
      codeSender.send(form.email)
    } else {
      showToast(t('auth.toast.completeAccountFirst'), 'error')
    }
  }

  async function register() {
    if (!validate()) {
      showToast(t('auth.toast.fixFormErrors'), 'error')
      return
    }
    submitting.value = true
    try {
      const { confirm_password: _, ...account } = form
      await usrSignupApi({ ...account, active: true })
      showToast(t('auth.toast.registerSuccess'), 'success')
      goToLogin()
    } catch (error) {
      console.error('Registration failed:', errorText(error))
      showToast(errorText(error) || t('auth.toast.registerFailed'), 'error')
    } finally {
      submitting.value = false
    }
  }

  // 整体作为一个 prop 传给左右两栏，用 reactive 包一层让模板直接取值
  return reactive({ form, field, codeSender, sendCode, regionOptions, submitting, register })
}

export type RegisterFormState = ReturnType<typeof useRegisterForm>
