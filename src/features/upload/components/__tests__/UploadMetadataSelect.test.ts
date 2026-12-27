import { mount } from '@vue/test-utils'
import { beforeAll, expect, it } from 'vitest'
import { i18n, loadCoreMessages, loadFeatureMessages } from '@/i18n'
import UploadMetadataSelect from '../UploadMetadataSelect.vue'

beforeAll(() =>
  Promise.all([
    loadCoreMessages('en'),
    loadFeatureMessages('upload'),
    loadFeatureMessages('datasets'),
  ]),
)

const textOf = (key: string, modelValue: string) =>
  mount(UploadMetadataSelect, {
    props: { field: { key, label: key, options: ['Brain', 'Other'], required: false }, modelValue },
    global: { plugins: [i18n], stubs: { SvgIcon: true } },
  }).text()

it('names banned symbols while typing, only for fields that go into the file name', () => {
  expect(textOf('organism_part', '5% agar').match(/Symbols not allowed: %/g)).toHaveLength(1)
  expect(textOf('organism_part', 'CD4+ T cells')).not.toContain('not allowed')
  expect(textOf('analyzer', 'TOF/TOF')).not.toContain('not allowed')
  expect(textOf('analyzer', '飞行时间')).toContain('English characters only')
})
