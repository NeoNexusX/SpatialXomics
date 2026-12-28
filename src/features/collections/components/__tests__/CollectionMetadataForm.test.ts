import { beforeAll, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { reactive } from 'vue'
import CollectionMetadataForm from '../CollectionMetadataForm.vue'
import TagInput from '@/shared/components/TagInput.vue'
import { toMetadataDraft } from '../../utils/metadataPatch'
import { i18n, loadCoreMessages, loadFeatureMessages } from '@/i18n'

const draft = () => reactive(toMetadataDraft({ name: 'Mouse kidney MSI' }))

const mountForm = (props: Record<string, unknown> = {}) =>
  mount(CollectionMetadataForm, {
    props: { draft: draft(), ...props },
    global: { plugins: [i18n] },
  })

// 组件模板用 $t：挂载时装上 i18n 实例，并预先加载英文语言包（断言保持英文原文）
beforeAll(() => Promise.all([loadCoreMessages('en'), loadFeatureMessages('collections')]))

describe('CollectionMetadataForm', () => {
  // 删减记录（2026-12-03 冗余清理）：分组渲染、required 星号个数、DOI 校验
  // （规则归 TagInput.test）、maxlength 属性（边界归 useCollectionEdit.test）、
  // field-sizing 类名、字符计数器等渲染检查已删。保留字段门控与交互逻辑。

  // 创建页把 name/description 交给专门的卡片，这里不能重复渲染
  it('hides fields listed in excludeKeys but keeps the rest of the group', () => {
    const wrapper = mountForm({ excludeKeys: ['name', 'description'] })

    expect(wrapper.text()).not.toContain('Name')
    expect(wrapper.text()).not.toContain('Description')
    // general 组仍有 member_type / collection_type
    expect(wrapper.text()).toContain('Member Type')
    expect(wrapper.text()).toContain('Collection Type')
  })

  it('offers a reset entry only for auto-managed fields the user has taken over', () => {
    const untouched = mountForm({ autoKeys: ['organism'], editedKeys: [] })
    expect(untouched.text()).not.toContain('Reset to detected')

    const locked = mountForm({ autoKeys: ['organism'], editedKeys: ['organism'] })
    expect(locked.text()).toContain('Reset to detected')

    // 不在 autoKeys 里的字段即使被标记也不显示（citation 是人工著录）
    const manual = mountForm({ autoKeys: ['organism'], editedKeys: ['organism', 'doi'] })
    expect(manual.text()).toContain('Reset to detected')
    expect(manual.findAll('button').map((b) => b.text())).toEqual(['Reset to detected'])
  })

  it('emits reset-field with the field key', async () => {
    const wrapper = mountForm({ autoKeys: ['organism'], editedKeys: ['organism'] })

    await wrapper.find('button').trigger('click')

    expect(wrapper.emitted('reset-field')).toEqual([['organism']])
  })

  // 重置按钮不能夹在 <label> 里：点它会把焦点/激活传给同一个 label 的控件
  it('keeps the reset button outside the field label', () => {
    const wrapper = mountForm({ autoKeys: ['organism'], editedKeys: ['organism'] })
    const button = wrapper.find('button')

    expect(button.element.closest('label')).toBeNull()
  })

  // 只有带词表的字段限制英文；DOI 有自己的格式规则，Access 是自由标签
  it('turns on englishOnly for vocabulary fields only', () => {
    const wrapper = mountForm()
    const flags = Object.fromEntries(
      wrapper.findAllComponents(TagInput).map((c) => [c.props('name'), c.props('englishOnly')]),
    )

    expect(flags).toMatchObject({
      'Member Type': true,
      Organism: true,
      Analyzer: true,
      DOI: false,
      Access: false,
    })
  })
})

it('appends suggestions only for newly selected models without replacing manual lists', () => {
  const form = draft()
  form.ionisation_source = ['ESI']
  const wrapper = mountForm({ draft: form })
  const models = wrapper
    .findAllComponents(TagInput)
    .find((input) => input.props('name') === 'Instrument Model')!
  models.vm.$emit('update:modelValue', ['Q Exactive HF', 'Q Exactive'])
  expect(form.analyzer).toEqual(['Orbitrap'])
  expect(form.ionisation_source).toEqual(['ESI', 'AP-MALDI'])
  form.analyzer = ['custom']
  models.vm.$emit('update:modelValue', ['Q Exactive HF', 'neofleX'])
  expect(form.analyzer).toEqual(['custom', 'TOF/TOF'])
})
