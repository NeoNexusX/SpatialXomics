import { beforeAll, describe, expect, it } from 'vitest'
import { loadCoreMessages, loadFeatureMessages } from '@/i18n'
import { useUploadMetadataForm } from '../useUploadMetadataForm'

beforeAll(() =>
  Promise.all([
    loadCoreMessages('en'),
    loadFeatureMessages('datasets'),
    loadFeatureMessages('upload'),
  ]),
)

function filledForm() {
  const metadata = useUploadMetadataForm()
  Object.assign(metadata.form.value, {
    polarity: 'Positive',
    ionisation_source: 'DESI',
    solvent: '95% Methanol (MeOH), 5% Water',
    instrument_model: 'timsTOF fleX',
    analyzer: 'Q-TOF',
    pixel_size_horizontal: '50',
    pixel_size_vertical: '50',
    organism: 'Mouse (Mus musculus)',
    organism_part: 'Brain',
    condition: 'Control',
    sample_stabilization: 'Fresh frozen',
    spectrum_mode: 'profile',
    storage_mode: 'processed',
  })
  return metadata
}

it.each([
  ['ESI', true],
  ['DESI', true],
  ['nano-DESI', true],
  ['AFADESI', true],
  ['LAESI', true],
  ['IR-MALDESI', true],
  ['MALDI', false],
  ['AP-MALDI', false],
  ['MALDI-2', false],
  ['AP-SMALDI', false],
  ['LDI', false],
  ['SALDI', false],
  ['SIMS', false],
])('%s requires a solvent: %s', (ionisation_source, required) => {
  const metadata = filledForm()
  Object.assign(metadata.form.value, {
    ionisation_source,
    solvent: '',
    maldi_matrix: 'DHB',
    maldi_matrix_application: 'Sublimation',
  })
  expect(metadata.validateMetadata()).toBe(required ? 'Solvent is required.' : '')
})

it('requires both matrix fields for MALDI but leaves the solvent empty by default', () => {
  const metadata = filledForm()
  expect(useUploadMetadataForm().form.value.solvent).toBe('')
  const form = metadata.form.value
  form.ionisation_source = 'MALDI'
  form.solvent = ''
  expect(metadata.validateMetadata()).toBe('MALDI Matrix is required.')
  form.maldi_matrix = 'DHB'
  expect(metadata.validateMetadata()).toBe('Matrix Application is required.')
  form.maldi_matrix_application = 'Other'
  expect(metadata.validateMetadata()).toContain('Please specify custom value')
})

it.each([
  ['Human (Homo sapiens)', true],
  ['Humans', true],
  ['H. sapiens', true],
  ['Homo sapien', true],
  ['Mouse (Mus musculus)', false],
  ['Humanized mouse', false],
  ['Non-human primate', false],
  ['Banana (Musa sapientum)', false],
])('%s requires an ethics approval number: %s', (organism, required) => {
  const metadata = filledForm()
  const form = metadata.form.value
  form.organism = organism
  form.ethics_approval_number = ' '
  expect(metadata.validateMetadata()).toBe(required ? 'Ethics Approval Number is required.' : '')
  form.ethics_approval_number = '伦审2023研第045号'
  expect(metadata.validateMetadata()).toBe('')
  expect(metadata.buildMetadataPayload()).toMatchObject({
    ethics_approval_number: '伦审2023研第045号',
  })
  form.ethics_approval_number = '伦'.repeat(129)
  expect(metadata.validateMetadata()).toBe(
    'Ethics Approval Number: Must be at most 128 characters.',
  )
})

it('converts numeric fields and omits empty or non-finite optional values', () => {
  const metadata = filledForm()
  const form = metadata.form.value
  form.is_public = false
  form.mz = 'Infinity'
  const payload = metadata.buildMetadataPayload()
  expect(payload).toMatchObject({
    pixel_size_horizontal: 50,
    pixel_size_vertical: 50,
    is_public: false,
  })
  expect(payload).not.toHaveProperty('resolving_power')
  expect(payload).not.toHaveProperty('mz')
  form.mz = '123.45'
  form.resolving_power = '100000'
  expect(metadata.buildMetadataPayload()).toMatchObject({ mz: 123.45, resolving_power: 100000 })
})

describe('validateMetadata English-only check', () => {
  it('passes a complete form written in English, Greek letters and units', () => {
    const metadata = filledForm()
    metadata.form.value.condition = 'α-synuclein, 37 °C, 5 µm'
    expect(metadata.validateMetadata()).toBe('')
  })

  it('blocks submission and names the field and characters', () => {
    const metadata = filledForm()
    metadata.form.value.organism_part = '乳腺 tissue'
    expect(metadata.validateMetadata()).toBe(
      'Organism Part: English characters only. Not supported: 乳, 腺',
    )
  })

  it('checks optional fields and the solvent too', () => {
    const metadata = filledForm()
    metadata.form.value.tissue_modification = 'OCT 包埋'
    expect(metadata.validateMetadata()).toContain('Tissue Modification')

    metadata.form.value.tissue_modification = ''
    metadata.form.value.solvent = '50% 甲醇'
    expect(metadata.validateMetadata()).toContain('Not supported: 甲, 醇')
  })

  it('blocks symbols that cannot go into the file name', () => {
    const metadata = filledForm()
    metadata.form.value.solvent = '50% Water'
    expect(metadata.validateMetadata()).toBe('')
    metadata.form.value.organism_part = '5% agar'
    expect(metadata.validateMetadata()).toBe('Organism Part: Symbols not allowed: %')
  })
})

it('keeps manual values during parsing, and clears all three fields on file change', () => {
  const metadata = filledForm()
  metadata.applyParsedSettings({
    instrumentModel: 'Q Exactive',
    analyzer: 'Orbitrap',
    ionSource: 'AP-MALDI',
  })
  expect(metadata.buildMetadataPayload()).toMatchObject({
    instrument_model: 'timsTOF fleX',
    ionisation_source: 'DESI',
    analyzer: 'Q-TOF',
  })
  metadata.resetParsedFields()
  expect(metadata.form.value).toMatchObject({
    instrument_model: '',
    ionisation_source: '',
    analyzer: '',
  })
  metadata.applyParsedSettings({
    instrumentModel: 'Q Exactive',
    analyzer: 'Orbitrap',
    ionSource: 'DESI',
  })
  expect(metadata.buildMetadataPayload()).toMatchObject({
    instrument_model: 'Q Exactive',
    analyzer: 'Orbitrap',
    ionisation_source: 'DESI',
  })
})
