import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { i18n, loadCoreMessages, loadFeatureMessages } from '@/i18n'
import * as parser from '../../utils/imzmlParser'
import UploadFilePicker from '../UploadFilePicker.vue'
import UploadModal from '../UploadModal.vue'

beforeAll(() =>
  Promise.all([
    loadCoreMessages('en'),
    loadFeatureMessages('datasets'),
    loadFeatureMessages('upload'),
  ]),
)
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const mountModal = () =>
  mount(UploadModal, {
    props: { isOpen: true },
    global: { plugins: [createPinia(), i18n], stubs: { SvgIcon: true } },
  })

function selectFiles(wrapper: ReturnType<typeof mountModal>) {
  wrapper.getComponent(UploadFilePicker).vm.$emit('pair-selected', {
    imzml: new File([], 'test.imzML'),
    ibd: new File([], 'test.ibd'),
    baseName: 'test',
  })
}

async function reopen(wrapper: ReturnType<typeof mountModal>) {
  await wrapper.get('dialog.modal-open button.btn-ghost').trigger('click')
  expect(wrapper.emitted('close')).toHaveLength(1)
  await wrapper.setProps({ isOpen: false })
  await wrapper.setProps({ isOpen: true })
}

const sourceSelector = 'select[aria-label="Ionisation Source"]'

it('changes the solvent label and required marker with the ion source', async () => {
  const wrapper = mountModal()
  const ionSource = wrapper.get(sourceSelector)
  const labels = () => wrapper.findAll('label').map((label) => label.text())

  await ionSource.setValue('MALDI-2')
  expect(labels()).toContain('Matrix Solvent')
  expect(labels()).toContain('MALDI Matrix *')
  await ionSource.setValue('DESI')
  expect(labels()).toContain('Solvent *')
  expect(labels()).toContain('MALDI Matrix')
})

it('requires an ethics approval number for human samples only and reports a long one', async () => {
  const wrapper = mountModal()
  const organism = wrapper.get('select[aria-label="Organism"]')
  const number = wrapper.get('input[aria-label="Ethics Approval Number"]')
  const fieldText = () => number.element.parentElement?.textContent?.trim()

  await organism.setValue('Mouse (Mus musculus)')
  expect(fieldText()).toBe('Ethics Approval Number')
  await number.setValue('x'.repeat(129))
  expect(fieldText()).toContain('Must be at most 128 characters.')
  await number.setValue('IACUC-1')
  await organism.setValue('Human (Homo sapiens)')
  expect(fieldText()).toMatch(/^Ethics Approval Number \*.*enter Exempt and the reason\.$/)
})

it('clears an unfinished Other without resetting new input after a quick reopen', async () => {
  vi.useFakeTimers()
  const wrapper = mountModal()
  await wrapper.get('select[aria-label="Organism"]').setValue('Other')
  await wrapper.get('input[aria-label="Organism"]').trigger('blur')
  expect(wrapper.text()).toContain('Please specify the value.')

  await reopen(wrapper)
  expect(wrapper.find('input[aria-label="Organism"]').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('Please specify the value.')
  await wrapper.get(sourceSelector).setValue('LAESI')
  await vi.advanceTimersByTimeAsync(300)
  expect(wrapper.get(sourceSelector).element).toHaveProperty('value', 'LAESI')
})

it('ignores a file that finishes parsing after the modal closes', async () => {
  let finish!: (settings: { ionSource: string }) => void
  vi.spyOn(parser, 'parseImzMLMSSettings').mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve
    }),
  )
  const wrapper = mountModal()
  selectFiles(wrapper)
  await reopen(wrapper)
  finish({ ionSource: 'MALDI' })
  await flushPromises()
  expect(wrapper.get(sourceSelector).element).toHaveProperty('value', '')
})

it('keeps the detected mode until the change is confirmed', async () => {
  vi.spyOn(parser, 'parseImzMLMSSettings').mockResolvedValueOnce({ spectrum_mode: 'profile' })
  const wrapper = mountModal()
  selectFiles(wrapper)
  await flushPromises()
  const mode = wrapper.get('select[aria-label="Spectrum Mode"]')
  expect(mode.element).toHaveProperty('value', 'profile')
  await mode.setValue('centroid')
  await wrapper.get('.modal-open .modal-action button:first-child').trigger('click')
  expect(mode.element).toHaveProperty('value', 'profile')
  await mode.setValue('centroid')
  await wrapper.get('.modal-open .modal-action button.btn-error').trigger('click')
  expect(mode.element).toHaveProperty('value', 'centroid')
})

it('groups models by manufacturer, fills both fields and permits manual overrides', async () => {
  const wrapper = mountModal()
  const model = wrapper.get('select[aria-label="Instrument Model"]')
  const analyzer = wrapper.get('select[aria-label="Analyzer"]')
  const source = wrapper.get(sourceSelector)
  expect(model.findAll('optgroup').map((g) => g.attributes('label'))).toEqual([
    'Bruker',
    'Thermo Fisher Scientific',
    'Shimadzu',
    'Waters',
  ])
  expect(analyzer.text()).not.toContain('timsTOF fleX')
  await model.setValue('timsTOF fleX MALDI-2')
  expect(source.element).toHaveProperty('value', 'MALDI-2')
  expect(analyzer.element).toHaveProperty('value', 'Q-TOF')
  await model.setValue('Q Exactive HF')
  expect(source.element).toHaveProperty('value', 'AP-MALDI')
  expect(analyzer.element).toHaveProperty('value', 'Orbitrap')
  await source.setValue('DESI')
  await analyzer.setValue('TOF')
  await model.setValue('Other')
  await wrapper.get('input[aria-label="Instrument Model"]').setValue('Custom system')
  expect(source.element).toHaveProperty('value', 'DESI')
  expect(analyzer.element).toHaveProperty('value', 'TOF')
})
