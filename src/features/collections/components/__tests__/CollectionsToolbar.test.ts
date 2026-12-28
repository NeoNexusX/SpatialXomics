import { beforeAll, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import CollectionsToolbar from '../CollectionsToolbar.vue'
import { i18n, loadCoreMessages, loadFeatureMessages } from '@/i18n'

beforeAll(() => Promise.all([loadCoreMessages('en'), loadFeatureMessages('collections')]))

const mountToolbar = () =>
  mount(CollectionsToolbar, {
    props: { searchApplied: '', mineOnly: false },
    global: { plugins: [i18n], stubs: { SvgIcon: true } },
  })

it('shows the fixed sort order', () => {
  const select = mountToolbar().get('select').element
  expect(select.selectedOptions[0]?.textContent).toBe('Sort by updated time')
})

it('clears the search box when the applied search is cleared elsewhere', async () => {
  const wrapper = mountToolbar()
  const input = wrapper.get('input[type="text"]')
  await input.setValue('kidney')
  await wrapper.setProps({ searchApplied: 'kidney' })
  await wrapper.setProps({ searchApplied: '' })
  expect(input.element).toHaveProperty('value', '')
})
