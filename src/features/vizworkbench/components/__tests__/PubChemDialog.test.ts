import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { i18n, loadCoreMessages, loadFeatureMessages } from '@/i18n'
import { searchPubChemByName } from '@/services/pubchem/api/pubchemApi'
import { PubChemNotFoundError, type PubChemCompound } from '@/services/pubchem/types/pubchem'
import PubChemDialog from '../PubChemDialog.vue'

vi.mock('@/services/pubchem/api/pubchemApi', () => ({ searchPubChemByName: vi.fn() }))
const search = vi.mocked(searchPubChemByName)

const compound = (title: string) =>
  ({ cid: 1, title, molecularWeight: 180.156, smiles: 'CCO' }) as PubChemCompound

beforeAll(() => Promise.all([loadCoreMessages('en'), loadFeatureMessages('vizworkbench')]))
beforeEach(() => {
  search.mockReset()
})
afterEach(() => {
  vi.restoreAllMocks()
})

const mountDialog = (query: string) =>
  mount(PubChemDialog, {
    props: { query },
    global: { plugins: [i18n], stubs: { SvgIcon: true } },
  })

it('ignores an earlier lookup that finishes after another name was opened', async () => {
  let finishFirst!: (value: PubChemCompound) => void
  search.mockReturnValueOnce(new Promise((resolve) => (finishFirst = resolve)))
  search.mockResolvedValueOnce(compound('Second compound'))
  const wrapper = mountDialog('first')
  await wrapper.setProps({ query: '' })
  await wrapper.setProps({ query: 'second' })
  await flushPromises()
  finishFirst(compound('First compound'))
  await flushPromises()
  expect(wrapper.text()).toContain('Second compound')
  expect(wrapper.text()).not.toContain('First compound')
})

it('retries without the parenthesised part, then names the original query', async () => {
  search.mockImplementation((name) => Promise.reject(new PubChemNotFoundError(name)))
  const wrapper = mountDialog('Glutathione (GSH)')
  await flushPromises()
  expect(search.mock.calls).toEqual([['Glutathione (GSH)'], ['Glutathione']])
  expect(wrapper.text()).toContain('No PubChem results for "Glutathione (GSH)".')
})

it('reports a failed request separately from an empty result', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  search.mockRejectedValueOnce(new Error('offline'))
  const wrapper = mountDialog('Glutathione (GSH)')
  await flushPromises()
  expect(search).toHaveBeenCalledOnce()
  expect(wrapper.text()).toContain('PubChem query failed')
})
