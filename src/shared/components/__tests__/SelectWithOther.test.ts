import { beforeAll, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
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

  // 元数据编辑弹窗需要与后端 128 字符上限对齐；默认仍是上传/注册表单的 50
  it('honors a custom maxLength for the free-text input', () => {
    const wrapper = mount(SelectWithOther, {
      props: { modelValue: 'Custom value', options: ['a', 'b'], maxLength: 128 },
      global: { stubs: { SvgIcon: true } },
    })

    expect(wrapper.find('input').attributes('maxlength')).toBe('128')
  })

  // 删减记录（2026-12-03 冗余清理）：挂 RegisterProfileForm 验证 blur 触发
  // validateField 的跨 feature 集成例已删——与第一条 blur 转发同语义。
})

describe('SelectWithOther custom text', () => {
  /** 父级用 v-model 回写，和真实表单一样 */
  async function mountControlled(
    extra: { modelValue?: string; customInputMode?: 'normalized' | 'verbatim' } = {},
  ) {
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

  it('replaces full-width punctuation in place and keeps the caret', async () => {
    const wrapper = await mountControlled()
    const el = inputOf(wrapper)

    el.value = 'a\u200Bb（c'
    el.setSelectionRange(4, 4)
    el.dispatchEvent(new Event('input'))
    await nextTick()

    expect(el.value).toBe('ab(c')
    expect(el.selectionStart).toBe(3)
    expect(wrapper.props('modelValue')).toBe('ab(c')
  })

  it('waits for the IME to finish before converting and emitting', async () => {
    const wrapper = await mountControlled()
    const el = inputOf(wrapper)

    el.value = 'Lymph （'
    el.dispatchEvent(new InputEvent('input', { isComposing: true }))
    await nextTick()
    expect(el.value).toBe('Lymph （')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()

    el.dispatchEvent(new CompositionEvent('compositionend'))
    await nextTick()
    expect(el.value).toBe('Lymph (')
    expect(wrapper.props('modelValue')).toBe('Lymph (')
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

  it('in verbatim mode emits the text as typed and defers to the parent error', async () => {
    const wrapper = await mountControlled({ modelValue: 'Custom', customInputMode: 'verbatim' })
    const input = wrapper.get('input')

    await input.setValue('  小鼠  ')
    expect(wrapper.props('modelValue')).toBe('  小鼠  ')
    expect(wrapper.text()).toContain('Not supported: 小, 鼠')

    await wrapper.setProps({ error: 'Parent error' })
    expect(wrapper.text()).toContain('Parent error')
    expect(wrapper.text()).not.toContain('Not supported')
  })
})
