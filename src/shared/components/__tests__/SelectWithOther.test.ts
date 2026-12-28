import { beforeAll, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import SelectWithOther from '../SelectWithOther.vue'
import { i18n, loadCoreMessages } from '@/i18n'

beforeAll(() => loadCoreMessages('en'))

describe('SelectWithOther blur', () => {
  it('forwards blur from the select', async () => {
    const wrapper = mount(SelectWithOther, {
      props: { modelValue: '', options: ['a', 'b'] },
      global: { stubs: { SvgIcon: true } },
    })

    await wrapper.find('select').trigger('blur')

    expect(wrapper.emitted('blur')).toHaveLength(1)
  })

  it('honors a custom maxLength for the free-text input', () => {
    const wrapper = mount(SelectWithOther, {
      props: { modelValue: 'Custom value', options: ['a', 'b'], maxLength: 128 },
      global: { plugins: [i18n], stubs: { SvgIcon: true } },
    })

    expect(wrapper.find('input').attributes('maxlength')).toBe('128')
  })

  // 删减记录（2026-12-03 冗余清理）：挂 RegisterProfileForm 验证 blur 触发
  // validateField 的跨 feature 集成例已删——与第一条 blur 转发同语义。
})

describe('SelectWithOther custom text', () => {
  /** 父级用 v-model 回写，和真实表单一样 */
  async function mountControlled(extra: { modelValue?: string; optional?: boolean } = {}) {
    const wrapper = mount(SelectWithOther, {
      props: { modelValue: 'Other', options: ['Liver', 'Other'], ...extra },
      global: { plugins: [i18n], stubs: { SvgIcon: true } },
    })
    await wrapper.setProps({
      'onUpdate:modelValue': (v: string) => wrapper.setProps({ modelValue: v }),
    })
    return wrapper
  }

  const inputOf = (wrapper: VueWrapper) => wrapper.get('input').element as HTMLInputElement

  it('names unsupported characters while typing and keeps the case on blur', async () => {
    const wrapper = await mountControlled()
    const input = wrapper.get('input')

    await input.setValue('timsTOF 肝')
    expect(wrapper.text()).toContain('English characters only. Not supported: 肝')

    await input.setValue('  timsTOF   fleX ')
    expect(wrapper.text()).not.toContain('Not supported')
    await input.trigger('blur')
    expect(wrapper.props('modelValue')).toBe('timsTOF fleX')
    expect(inputOf(wrapper).value).toBe('timsTOF fleX')
  })

  it('keeps the space just typed when the error clears', async () => {
    const wrapper = await mountControlled()
    const input = wrapper.get('input')

    await input.setValue('Lymph 淋')
    await input.setValue('Lymph ')
    expect(inputOf(wrapper).value).toBe('Lymph ')
    expect(wrapper.props('modelValue')).toBe('Lymph')
  })

  it('emits converted text right away and shows it once the input loses focus', async () => {
    const wrapper = await mountControlled()
    const input = wrapper.get('input')

    await input.setValue('a（b')
    expect(inputOf(wrapper).value).toBe('a（b')
    expect(wrapper.props('modelValue')).toBe('a(b')
    await input.trigger('blur')
    expect(inputOf(wrapper).value).toBe('a(b')
  })

  it('waits for IME composition to finish before emitting', async () => {
    const wrapper = await mountControlled()
    const input = wrapper.get('input')
    await input.trigger('compositionstart')
    inputOf(wrapper).value = 'Ａ（'
    await input.trigger('input')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    await input.trigger('compositionend')
    expect(wrapper.emitted('update:modelValue')).toEqual([['A(']])
  })

  it('allows an optional Other to stay empty without storing the placeholder', async () => {
    const wrapper = await mountControlled({ modelValue: 'Liver', optional: true })
    await wrapper.get('select').setValue('Other')
    await wrapper.get('input').trigger('blur')
    expect(wrapper.props('modelValue')).toBe('')
    expect(wrapper.text()).not.toContain('Please specify the value.')
  })

  it('clearing the text keeps the input open and empties the value', async () => {
    const wrapper = await mountControlled()
    const input = wrapper.get('input')

    await input.setValue('Liverish')
    await input.setValue('')
    expect(wrapper.props('modelValue')).toBe('')
    await wrapper.get('input').trigger('blur')
    expect(wrapper.text()).toContain('Please specify the value.')
  })

  it('defers to the parent error when editing an optional field', async () => {
    const wrapper = await mountControlled({ modelValue: 'Custom', optional: true })
    const input = wrapper.get('input')

    await input.setValue('  小鼠  ')
    expect(wrapper.props('modelValue')).toBe('小鼠')
    expect(wrapper.text()).toContain('Not supported: 小, 鼠')

    await wrapper.setProps({ error: 'Parent error' })
    expect(wrapper.text()).toContain('Parent error')
    expect(wrapper.text()).not.toContain('Not supported')
  })
})
