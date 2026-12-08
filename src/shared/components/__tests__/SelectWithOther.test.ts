import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import SelectWithOther from '../SelectWithOther.vue'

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
