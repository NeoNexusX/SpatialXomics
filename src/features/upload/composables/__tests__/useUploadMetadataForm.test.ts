import { beforeAll, describe, expect, it } from 'vitest'
import { loadCoreMessages, loadFeatureMessages } from '@/i18n'
import { useUploadMetadataForm } from '../useUploadMetadataForm'

beforeAll(() => Promise.all([loadCoreMessages('en'), loadFeatureMessages('upload')]))

function filledForm() {
  const metadata = useUploadMetadataForm()
  Object.assign(metadata.form.value, {
    polarity: 'Positive',
    ionisation_source: 'DESI',
    analyzer: 'timsTOF fleX',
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
})
