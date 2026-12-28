import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive, ref } from 'vue'

const locale = ref('en')
vi.mock('@/shared/composables/useLocale', () => ({ useLocale: () => ({ locale }) }))
vi.mock('@/i18n', () => ({ t: (key: string) => `${locale.value}:${key}` }))

import { CONFIRM_PASSWORD_RULE, EMAIL_RULE, PASSWORD_RULE } from '../../constants/validationRules'
import { useFormValidation } from '../useFormValidation'

const scope = effectScope()
afterEach(() => {
  locale.value = 'en'
})

function setup() {
  const form = reactive({ email: '', password: '', confirm_password: '', orcid: '' })
  const validation = scope.run(() =>
    useFormValidation(form, {
      email: EMAIL_RULE,
      password: PASSWORD_RULE,
      confirm_password: CONFIRM_PASSWORD_RULE,
    }),
  )!
  return { form, ...validation }
}

describe('useFormValidation', () => {
  it('validates only the requested fields and reports the result', () => {
    const { form, errors, validate } = setup()
    form.email = 'not-an-email'
    expect(validate(['email'])).toBe(false)
    expect(errors).toMatchObject({ email: 'en:auth.validation.emailInvalid', password: '' })

    Object.assign(form, { email: 'a@b.co', password: 'abcd1234', confirm_password: 'abcd1234' })
    expect(validate()).toBe(true)
  })

  it('binds a field: writes the value, validates on blur and clears on focus', () => {
    const { form, errors, field } = setup()
    field('email')['onUpdate:modelValue']('a@')
    expect(form.email).toBe('a@')

    field('email').onBlur()
    expect(field('email').error).toBe('en:auth.validation.emailInvalid')
    field('email').onFocus()
    expect(errors.email).toBe('')
  })

  it('checks the confirmation again when the password changes', async () => {
    const { form, errors, validate } = setup()
    Object.assign(form, { password: 'abcd1234', confirm_password: 'abcd1234' })
    expect(validate(['confirm_password'])).toBe(true)

    form.password = 'abcd12345'
    await nextTick()
    expect(errors.confirm_password).toBe('en:auth.validation.passwordMismatch')
  })

  it('translates the visible errors when the language changes', async () => {
    const { errors, validate } = setup()
    validate(['email'])
    locale.value = 'zh-CN'
    await nextTick()
    expect(errors).toMatchObject({ email: 'zh-CN:auth.validation.emailRequired', password: '' })
  })
})
