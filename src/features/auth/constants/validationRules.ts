import { t } from '@/i18n'
import type { FieldRule } from '../composables/useFormValidation'

export const EMAIL_RULE: FieldRule = {
  required: () => t('auth.validation.emailRequired'),
  pattern: /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/,
  invalid: () => t('auth.validation.emailInvalid'),
}

/** 修改邮箱用的规则比注册宽松，是有意保留的，不要和上面合并 */
export const PROFILE_EMAIL_RULE: FieldRule = {
  ...EMAIL_RULE,
  pattern: /^[^@\s]+@[^@\s]+\.[^@\s]+$/,
}

export const CODE_RULE: FieldRule = {
  required: () => t('auth.validation.verificationCodeRequired'),
  pattern: /^[0-9]{6}$/,
  invalid: () => t('auth.validation.codeInvalid'),
}

export const PASSWORD_RULE: FieldRule = {
  required: () => t('auth.validation.passwordRequired'),
  pattern: /^(?=.*[a-zA-Z])(?=.*\d).{8,25}$/,
  invalid: () => t('auth.validation.passwordInvalid'),
}

export const CONFIRM_PASSWORD_RULE: FieldRule = {
  required: () => t('auth.validation.confirmPasswordRequired'),
  sameAs: 'password',
  invalid: () => t('auth.validation.passwordMismatch'),
}
