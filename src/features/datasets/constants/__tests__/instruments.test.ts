import { expect, it } from 'vitest'
import { deriveAcquisition } from '@/features/vizworkbench/utils/acquisition'
import { mapItemToDataset } from '../../mappers/datasetMapper'
import { ANALYZERS, ION_SOURCES } from '../datasetMetadata'
import { INSTRUMENT_MODELS, instrumentByAccession, instrumentOf } from '../instruments'

it('has unique models, each with a separate analyzer and source', () => {
  expect(new Set(INSTRUMENT_MODELS).size).toBe(INSTRUMENT_MODELS.length)
  for (const model of INSTRUMENT_MODELS.filter((name) => name !== 'Other')) {
    const item = instrumentOf(model)
    expect(item?.manufacturer).toBeTruthy()
    expect(ANALYZERS).not.toContain(model)
    expect(ANALYZERS).toContain(item?.analyzer)
    expect(ION_SOURCES).toContain(item?.ionSource)
  }
})

it('gives each PSI-MS accession to one model and names the models without one', () => {
  const items = INSTRUMENT_MODELS.flatMap((model) => instrumentOf(model) ?? [])
  const accessions = items.flatMap((item) => item.accessions)
  expect(new Set(accessions).size).toBe(accessions.length)
  for (const item of items)
    for (const id of item.accessions) expect(instrumentByAccession(id)).toBe(item)
  expect(items.filter((item) => !item.accessions.length).map((item) => item.model)).toEqual([
    'rapifleX TOF/TOF',
    'iMScope TRIO',
    'iMScope QT',
    'iMScope QT (LCMS-9030)',
    'iMScope QT (LCMS-9050)',
  ])
})

it('preserves existing overrides and custom text when loading a file', () => {
  const public_id = 'qW3rT5yU7iO9pA1s'
  expect(
    mapItemToDataset({
      public_id,
      instrument_model: 'neofleX',
      analyzer: 'TOF',
      ionisation_source: 'LDI',
    }),
  ).toMatchObject({ instrumentModel: 'neofleX', analyzer: 'TOF', ionSource: 'LDI' })
  expect(mapItemToDataset({ public_id, analyzer: 'custom TOF' })).toMatchObject({
    instrumentModel: '',
    analyzer: 'custom TOF',
    ionSource: '',
  })
})

it('reads old Zarr attributes without inferring an ion source', () => {
  expect(deriveAcquisition({ analyzer: 'TimsTOF flex' }, null, [])).toMatchObject({
    instrumentModel: 'timsTOF fleX',
    analyzer: 'Q-TOF',
    ionSource: '',
  })
})
