import { beforeAll, describe, expect, it } from 'vitest'
import { loadCoreMessages, loadFeatureMessages } from '@/i18n'
import {
  buildFileMetadataPatch,
  changedFileMetadataKeys,
  findFileMetadataNumberAdjustments,
  readFileMetadataIssues,
  toFileMetadataDraft,
  validateFileMetadataDraft,
} from '../fileMetadataPatch'
import { sampleInfo } from '@/features/datasets/constants/fileMetadataFields'
import { mapItemToDataset } from '@/features/datasets/mappers/datasetMapper'
import type { File } from '@/features/datasets/types/dataset'

beforeAll(() => Promise.all([loadCoreMessages('en'), loadFeatureMessages('datasets')]))

const TOO_LONG = 'Must be at most 128 characters.'
const INVALID_NUMBER = 'Must be a number greater than or equal to 0.'

const baseFile = {
  publicId: 'qW3rT5yU7iO9pA1s',
  imagePath: 'images/file_7/',
  name: 'kidney',
  submitTime: '2026-09-10T00:00:00',
  submitter: 'u',
  status: 'completed',
  isPublic: true,
  organism: 'Mouse',
  organismPart: 'Kidney',
  polarity: 'Positive',
  ionSource: 'MALDI',
  analyzer: 'TOF',
  pixelSizeHorizontal: 50,
  pixelSizeVertical: 50,
  resolvingPower: 140000,
  mz: 200,
  spectrumMode: 'profile',
  storageMode: 'processed',
} as File

describe('toFileMetadataDraft', () => {
  it('maps camelCase File fields into snake_case draft with "" / string defaults', () => {
    const draft = toFileMetadataDraft(baseFile)

    expect(draft).toMatchObject({
      organism: 'Mouse',
      organism_part: 'Kidney',
      polarity: 'Positive',
      ionisation_source: 'MALDI',
      analyzer: 'TOF',
      pixel_size_horizontal: '50',
      pixel_size_vertical: '50',
      resolving_power: '140000',
      mz: '200',
      maldi_matrix: '', // 未填字段归一
      sample_stabilization: '',
    })
    expect(draft).not.toHaveProperty('spectrum_mode')
    expect(draft).not.toHaveProperty('storage_mode')
  })

  it('keeps numeric zero and missing numbers as "0" / "" respectively', () => {
    const file = { ...baseFile, pixelSizeHorizontal: 0, pixelSizeVertical: undefined } as File
    const draft = toFileMetadataDraft(file)

    expect(draft.pixel_size_horizontal).toBe('0')
    expect(draft.pixel_size_vertical).toBe('')
  })
})

describe('buildFileMetadataPatch', () => {
  it('returns an empty patch when nothing changed', () => {
    expect(buildFileMetadataPatch(baseFile, toFileMetadataDraft(baseFile))).toEqual({})
  })

  it('includes only changed text keys with snake_case names', () => {
    const draft = toFileMetadataDraft(baseFile)
    draft.organism = 'Rat'
    draft.maldi_matrix = 'DHB (2,5-Dihydroxybenzoic acid)'
    draft.polarity = 'Negative'
    draft.analyzer = 'Orbitrap'

    expect(buildFileMetadataPatch(baseFile, draft)).toEqual({
      organism: 'Rat',
      maldi_matrix: 'DHB (2,5-Dihydroxybenzoic acid)',
      polarity: 'Negative',
      analyzer: 'Orbitrap',
    })
  })

  it('sends text fields even when cleared to empty string', () => {
    const draft = toFileMetadataDraft(baseFile)
    draft.organism = ''

    expect(buildFileMetadataPatch(baseFile, draft)).toEqual({ organism: '' })
  })

  it('sends a changed numeric field as a number, not a string', () => {
    const draft = toFileMetadataDraft(baseFile)
    draft.mz = '500'

    const patch = buildFileMetadataPatch(baseFile, draft)

    expect(patch).toEqual({ mz: 500 })
    expect(typeof patch.mz).toBe('number')
  })

  it('sends only the one instrument field the user changed', () => {
    const draft = toFileMetadataDraft(baseFile)
    draft.pixel_size_vertical = '40'

    expect(buildFileMetadataPatch(baseFile, draft)).toEqual({ pixel_size_vertical: 40 })
  })

  it('sends 0 (not null) when a numeric field is cleared', () => {
    const draft = toFileMetadataDraft(baseFile)
    draft.pixel_size_horizontal = ''
    draft.mz = ''

    const patch = buildFileMetadataPatch(baseFile, draft)

    expect(patch).toEqual({ pixel_size_horizontal: 0, mz: 0 })
    expect(Object.values(patch)).not.toContain(null)
  })

  it('skips invalid numeric input instead of emitting NaN / Infinity / null', () => {
    for (const invalid of ['-1', 'abc', 'NaN', 'Infinity', '-Infinity', '1e309']) {
      const draft = toFileMetadataDraft(baseFile)
      draft.mz = invalid
      expect(buildFileMetadataPatch(baseFile, draft)).toEqual({})
    }
  })

  it('never sends spectrum_mode / storage_mode even if they exist on the draft', () => {
    const draft = {
      ...toFileMetadataDraft(baseFile),
      spectrum_mode: 'centroid',
      storage_mode: 'continuous',
    } as unknown as Parameters<typeof buildFileMetadataPatch>[1]

    expect(buildFileMetadataPatch(baseFile, draft)).toEqual({})
  })

  // 回归：solvent 曾被漏出可改字段清单（其余样本属性都能改，只有它改不了）
  it('round-trips solvent and sends it as a plain text field when changed', () => {
    const file = { ...baseFile, solvent: '50% Methanol (MeOH), 50% Water' } as File

    expect(toFileMetadataDraft(file).solvent).toBe('50% Methanol (MeOH), 50% Water')

    const draft = toFileMetadataDraft(file)
    draft.solvent = '100% Water'
    expect(buildFileMetadataPatch(file, draft)).toEqual({ solvent: '100% Water' })
  })
})

describe('changedFileMetadataKeys', () => {
  it('reports only raw draft values that differ from the file', () => {
    const draft = toFileMetadataDraft(baseFile)
    expect(changedFileMetadataKeys(baseFile, draft)).toEqual([])

    draft.analyzer = 'FTICR'
    draft.mz = '300'

    expect(changedFileMetadataKeys(baseFile, draft)).toEqual(['analyzer', 'mz'])
  })
})

describe('server numeric precision', () => {
  it('reports changed submitted numbers using the persisted values', () => {
    expect(
      findFileMetadataNumberAdjustments(
        { resolving_power: 140000.5, mz: 123456.789, pixel_size_horizontal: 12.5 },
        { ...baseFile, resolvingPower: 140000, mz: 123457, pixelSizeHorizontal: 12.5 },
      ),
    ).toEqual([
      { key: 'resolving_power', submitted: 140000.5, stored: 140000 },
      { key: 'mz', submitted: 123456.789, stored: 123457 },
    ])
  })

  it('does not flag omitted fields, equal values, or missing response values', () => {
    expect(findFileMetadataNumberAdjustments({ mz: 200 }, { ...baseFile, mz: 200 })).toEqual([])
    expect(findFileMetadataNumberAdjustments({ mz: 200 }, { ...baseFile, mz: undefined })).toEqual(
      [],
    )
    expect(findFileMetadataNumberAdjustments({}, { ...baseFile, mz: 123457 })).toEqual([])
  })
})

describe('validateFileMetadataDraft', () => {
  const errorsWith = (changes: Partial<ReturnType<typeof toFileMetadataDraft>>, file = baseFile) =>
    validateFileMetadataDraft(file, { ...toFileMetadataDraft(file), ...changes })

  it('limits text to 128 characters', () => {
    expect(errorsWith({ organism: 'a'.repeat(128) })).toEqual({})
    expect(errorsWith({ organism: 'a'.repeat(129) })).toEqual({ organism: TOO_LONG })
    // emoji 是代理对，按码点计数才和后端的 len 一致：超长与否只看个数
    expect(errorsWith({ organism: '😀'.repeat(128) }).organism).not.toBe(TOO_LONG)
    expect(errorsWith({ organism: '😀'.repeat(129) }).organism).toBe(TOO_LONG)
  })

  it('accepts empty, zero and finite non-negative numbers and rejects the rest', () => {
    for (const mz of ['', '0', '0.5', '.5', '1e3', '+2', ' 50 ']) {
      expect(errorsWith({ mz })).toEqual({})
    }
    for (const mz of ['-1', 'abc', 'NaN', 'Infinity', '-Infinity', '1e309']) {
      expect(errorsWith({ mz })).toEqual({ mz: INVALID_NUMBER })
    }
  })

  it('checks only changed fields and requires English text in them', () => {
    const legacy = { ...baseFile, organismPart: '肾脏' } as File
    expect(errorsWith({ condition: 'Control 对照', analyzer: 'timsTOF fleX α' }, legacy)).toEqual({
      condition: 'English characters only. Not supported: 对, 照',
    })
  })

  it('rejects symbols only in the fields that go into the file name', () => {
    expect(
      errorsWith({ organism: 'A/B', organism_part: '5% agar: 5%', ionisation_source: 'a|b' }),
    ).toEqual({
      organism: 'Symbols not allowed: /',
      organism_part: 'Symbols not allowed: % :',
      ionisation_source: 'Symbols not allowed: |',
    })
    expect(errorsWith({ solvent: '50% Water', analyzer: 'TOF/TOF' })).toEqual({})
    expect(errorsWith({ organism_part: "CD4+ T cells (Crohn's), α-zone" })).toEqual({})
    const legacy = { ...baseFile, organismPart: '5% agar' } as File
    expect(errorsWith({ condition: 'Control' }, legacy)).toEqual({})
  })
})

describe('ethics approval number', () => {
  const HUMAN = 'Human (Homo sapiens)'
  const REQUIRED = { ethics_approval_number: 'Required for human samples.' }
  const edit = (from: Partial<File>, changes: Partial<ReturnType<typeof toFileMetadataDraft>>) => {
    const file = { ...baseFile, ...from }
    return validateFileMetadataDraft(file, { ...toFileMetadataDraft(file), ...changes })
  }

  it('may contain Chinese and stay blank on old human records', () => {
    expect(edit({ organism: HUMAN }, { condition: 'Cancer' })).toEqual({})
    expect(edit({ organism: HUMAN }, { ethics_approval_number: '伦审2023研第045号' })).toEqual({})
  })

  it('cannot be cleared from a human sample or skipped when changing to one', () => {
    const approved = { organism: HUMAN, ethicsApprovalNumber: 'KY-1' }
    expect(edit(approved, { ethics_approval_number: ' ' })).toEqual(REQUIRED)
    expect(edit(approved, { organism: 'Mouse', ethics_approval_number: '' })).toEqual({})
    expect(edit({}, { organism: HUMAN })).toEqual(REQUIRED)
    expect(edit({}, { organism: HUMAN, ethics_approval_number: 'KY-1' })).toEqual({})
  })

  it('is listed in the sample info, empty when the record has none', () => {
    const shown = (ethics_approval_number?: string) =>
      sampleInfo(mapItemToDataset({ public_id: baseFile.publicId, ethics_approval_number }))
    const label = 'Ethics Approval Number'
    expect(shown('伦审2023研第045号')).toContainEqual({ label, value: '伦审2023研第045号' })
    expect(shown()).toContainEqual({ label, value: '' })
  })
})

describe('readFileMetadataIssues', () => {
  it('splits a 422 body into field messages and the rest', () => {
    expect(
      readFileMetadataIssues([
        { loc: ['body', 'mz'], msg: 'Input should be >= 0', type: 'greater_than_equal' },
        { loc: ['body', 'organism'], msg: 'At most 128', type: 'string_too_long' },
        { loc: ['body', 'polarity'], msg: 'Not allowed here', type: 'value_error' },
        { loc: ['body', 'spectrum_mode'], msg: 'Unknown field', type: 'extra_forbidden' },
        { msg: 'no loc' },
        null,
      ]),
    ).toEqual({
      fields: { mz: INVALID_NUMBER, organism: TOO_LONG, polarity: 'Not allowed here' },
      others: ['Unknown field', 'no loc', 'Invalid value'],
    })
  })

  it('finds nothing in a body that is not a list (403, 404)', () => {
    const nothing = { fields: {}, others: [] }
    expect(readFileMetadataIssues('Permission denied')).toEqual(nothing)
    expect(readFileMetadataIssues(null)).toEqual(nothing)
  })
})
