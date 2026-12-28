import { reactive, watch } from 'vue'
import { useLocale } from '@/shared/composables/useLocale'

/** 文案写成函数：规则表在模块顶层，要在校验那一刻按当前界面语言取 */
export interface FieldRule {
  required?: () => string
  /** 同时用作输入框的 pattern 属性，所以不能带标志位，字符类里的 - 要转义 */
  pattern?: RegExp
  invalid?: () => string
  /** 必须与另一个字段相同，用于确认密码 */
  sameAs?: string
}

/** 表单校验：失焦时校验，聚焦时清掉错误，提交前用 validate 整体检查 */
export function useFormValidation<Field extends string>(
  form: Record<Field, string>,
  rules: Partial<Record<Field, FieldRule>>,
) {
  const names = Object.keys(form) as Field[]
  const errors = reactive(Object.fromEntries(names.map((name) => [name, '']))) as Record<
    Field,
    string
  >

  function errorOf(name: Field): string {
    const rule = rules[name]
    const value = form[name]
    if (!rule) return ''
    if (!value) return rule.required?.() ?? ''
    const mismatch = rule.sameAs !== undefined && value !== form[rule.sameAs as Field]
    if (mismatch || (rule.pattern && !rule.pattern.test(value))) return rule.invalid?.() ?? ''
    return ''
  }

  function validateField(name: Field) {
    errors[name] = errorOf(name)
  }

  /** 校验给定字段（默认全部），全部通过返回 true */
  function validate(fields: Field[] = names): boolean {
    fields.forEach(validateField)
    return fields.every((name) => !errors[name])
  }

  /** 用 v-bind 绑到输入组件上：值、错误文案、失焦校验和聚焦清除 */
  function field(name: Field) {
    return {
      modelValue: form[name],
      'onUpdate:modelValue': (value: string | number) => (form[name] = String(value)),
      pattern: rules[name]?.pattern?.source,
      error: errors[name],
      onFocus: () => (errors[name] = ''),
      onBlur: () => validateField(name),
    }
  }

  /** 清空表单和错误 */
  function reset() {
    for (const name of names) {
      form[name] = ''
      errors[name] = ''
    }
  }

  // 改了密码后，已填的确认密码要重新比对
  for (const name of names) {
    const target = rules[name]?.sameAs as Field | undefined
    if (target) {
      watch(
        () => form[target],
        () => form[name] && validateField(name),
      )
    }
  }

  // 错误文案是按校验那一刻的语言生成的，切语言后重算正在显示的错误
  const { locale } = useLocale()
  watch(locale, () => names.filter((name) => errors[name]).forEach(validateField))

  return { errors, field, validate, reset }
}
