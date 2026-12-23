import type { ION_SOURCES } from '../constants/datasetMetadata'

export type SourceFamily = 'maldi' | 'ldi' | 'esi' | 'sims' | 'other'

/** 上传和注释共用同一套分类。新增词表项时必须指定家族，自填值按关键词识别。 */
const SOURCE_FAMILY: Record<(typeof ION_SOURCES)[number], SourceFamily> = {
  MALDI: 'maldi',
  'AP-MALDI': 'maldi',
  'AP-SMALDI': 'maldi',
  'MALDI-2': 'maldi',
  LDI: 'ldi',
  SALDI: 'ldi',
  DESI: 'esi',
  ESI: 'esi',
  'nano-DESI': 'esi',
  AFADESI: 'esi',
  'IR-MALDESI': 'esi',
  LAESI: 'esi',
  SIMS: 'sims',
  Other: 'other',
}

export function sourceFamilyOf(ionSource: string | null | undefined): SourceFamily {
  const raw = (ionSource ?? '').trim()
  if (Object.prototype.hasOwnProperty.call(SOURCE_FAMILY, raw)) {
    return SOURCE_FAMILY[raw as keyof typeof SOURCE_FAMILY]
  }
  const s = raw.toLowerCase()
  if (/desi|laesi|\besi\b/.test(s)) return 'esi'
  if (/maldi/.test(s)) return 'maldi'
  if (/saldi|\bldi\b/.test(s)) return 'ldi'
  if (/sims/.test(s)) return 'sims'
  return 'other'
}
