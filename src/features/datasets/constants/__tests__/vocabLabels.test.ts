import { beforeAll, expect, it } from 'vitest'
import { loadCoreMessages, loadFeatureMessages } from '@/i18n'
import { formatVocabOrText } from '../vocabLabels'

beforeAll(() => Promise.all([loadCoreMessages('en'), loadFeatureMessages('datasets')]))

it('formatVocabOrText shows custom text and units exactly as stored', () => {
  expect(formatVocabOrText('50% Methanol (MeOH), 1 mM Acetic acid')).toBe(
    '50% Methanol (MeOH), 1 mM Acetic acid',
  )
  expect(formatVocabOrText('α-synuclein KO')).toBe('α-synuclein KO')
  expect(formatVocabOrText('constructor')).toBe('constructor')
  expect(formatVocabOrText('')).toBe('—')
})
