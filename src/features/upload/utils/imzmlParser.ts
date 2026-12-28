import { ANALYZERS, ION_SOURCES } from '@/features/datasets/constants/datasetMetadata'
import {
  INSTRUMENT_MODELS,
  instrumentByAccession,
  instrumentOf,
} from '@/features/datasets/constants/instruments'
import type { Polarity } from '@/shared/chem/polarity'

type Param = { accession: string; name: string; value: string }

export type ImzMLMSSettings = {
  polarity?: Polarity
  instrumentModel?: string
  ionSource?: string
  analyzer?: string
  pixelSizeX?: number
  pixelSizeY?: number
  spectrum_mode?: 'profile' | 'centroid'
  storage_mode?: 'continuous' | 'processed'
}

// 官方编号全局唯一，写在文件哪里含义都一样。同类编号同时出现时，取排在前面的。
const SPECTRUM_MODES = { 'MS:1000127': 'centroid', 'MS:1000128': 'profile' } as const
const STORAGE_MODES = { 'IMS:1000030': 'continuous', 'IMS:1000031': 'processed' } as const
const SOURCES = {
  'MS:1000239': 'AP-MALDI',
  'MS:1002011': 'DESI',
  'MS:1000405': 'SALDI',
  'MS:1000075': 'MALDI',
  'MS:1000393': 'LDI',
  'MS:1000402': 'SIMS',
  'MS:1000073': 'ESI',
  'MS:1000398': 'ESI',
} as const satisfies Record<string, (typeof ION_SOURCES)[number]>
const ION_TRAPS = ['MS:1000264', 'MS:1000082', 'MS:1000078', 'MS:1000083', 'MS:1000291']

export async function parseImzMLMSSettings(file: File): Promise<ImzMLMSSettings> {
  try {
    const params = readParams(await readHead(file))
    const ids = new Set(params.map((p) => p.accession))
    return {
      polarity: parsePolarity(params),
      ...parseInstrument(params, ids),
      ...parsePixelSize(params),
      spectrum_mode: firstMatch(SPECTRUM_MODES, ids),
      storage_mode: firstMatch(STORAGE_MODES, ids),
    }
  } catch {
    return {}
  }
}

/** 采集信息都在第一个谱图结束之前，后面只是逐像素重复。文件头超过 64 KB 时才继续往下读。 */
async function readHead(file: File): Promise<string> {
  let text = ''
  for (const size of [64 * 1024, 1024 * 1024, 10 * 1024 * 1024]) {
    text = await file.slice(0, size).text()
    const end = text.indexOf('</spectrum>')
    if (end >= 0) return text.slice(0, end)
    if (size >= file.size || !text.includes('<mzML')) break
  }
  return text
}

function readParams(text: string): Param[] {
  return Array.from(text.matchAll(/<(?:cv|user)Param\s([^>]*)/gi), ([, tag = '']) => ({
    accession: readAttribute(tag, /\baccession\s*=\s*"([^"]*)"/).toUpperCase(),
    name: readAttribute(tag, /\bname\s*=\s*"([^"]*)"/),
    value: readAttribute(tag, /\bvalue\s*=\s*"([^"]*)"/),
  }))
}

function readAttribute(tag: string, attribute: RegExp): string {
  return attribute.exec(tag)?.[1]?.trim() ?? ''
}

function firstMatch<T>(table: Record<string, T>, ids: Set<string>): T | undefined {
  return Object.entries(table).find(([id]) => ids.has(id))?.[1]
}

function parsePolarity(params: Param[]): Polarity | undefined {
  for (const { accession } of params) {
    if (accession === 'MS:1000130') return 'positive'
    if (accession === 'MS:1000129') return 'negative'
  }
  for (const { name } of params) {
    if (/^positive scan$/i.test(name)) return 'positive'
    if (/^negative scan$/i.test(name)) return 'negative'
  }
  return undefined
}

function parseInstrument(params: Param[], ids: Set<string>) {
  // 认不出就留空，不用相近型号代替。
  const instrument =
    params.map((p) => instrumentByAccession(p.accession)).find(Boolean) ??
    instrumentOf(readField(params, /\binstrument[ _]model$/i, INSTRUMENT_MODELS))
  return {
    instrumentModel: instrument?.model,
    ionSource:
      readField(params, /^(?:ion|ionisation|ionization)[ _]source$/i, ION_SOURCES) ??
      firstMatch(SOURCES, ids) ??
      instrument?.ionSource,
    analyzer:
      readField(params, /^(?:mass[ _])?analyzer$/i, ANALYZERS) ??
      parseAnalyzer(ids, instrument?.analyzer),
  }
}

/** 有些转换器把型号、离子源或分析器写成具名参数；名称会互相包含，只认整名。 */
function readField(params: Param[], field: RegExp, options: readonly string[]) {
  return params
    .filter((p) => p.value && field.test(p.name))
    .map((p) => sameName(p.value, options))
    .find(Boolean)
}

function sameName(value: string, options: readonly string[]) {
  const name = normalizeTerm(value)
    .replace(/^exploris (120|240|480)$/, 'orbitrap exploris $1')
    .replace(/^(q exactive.*?) orbitrap\b/, '$1')
    .replace(/ maldi2$/, ' maldi 2')
  return options.find((option) => option !== 'Other' && normalizeTerm(option) === name)
}

function normalizeTerm(value: string): string {
  return value
    .toLowerCase()
    .replace(/[-()\s]+/g, ' ')
    .trim()
}

function parseAnalyzer(ids: Set<string>, suggested?: string): string | undefined {
  const quadrupole = ids.has('MS:1000081')
  const trap = ION_TRAPS.some((id) => ids.has(id))
  if (ids.has('MS:1000484')) return 'Orbitrap'
  if (ids.has('MS:1000079')) return 'FTICR'
  if (ids.has('MS:1000084')) {
    // 文件会分别列出混合分析器的各级部件，单个 TOF 不应冲掉型号的完整架构。
    if (suggested && ['Q-TOF', 'Q-MRT', 'IT-TOF', 'TOF/TOF'].includes(suggested)) return suggested
    return quadrupole ? 'Q-TOF' : trap ? 'IT-TOF' : 'TOF'
  }
  return suggested ?? (trap ? 'Ion Trap' : quadrupole ? 'Quadrupole' : undefined)
}

function parsePixelSize(params: Param[]): { pixelSizeX?: number; pixelSizeY?: number } {
  let x: number | undefined
  let y: number | undefined
  // X 的名称随词表版本变过，按编号识别；旧词表里同编号的 pixel size 是面积，不读。
  for (const p of params) {
    const name = p.name.toLowerCase()
    const size = Number(p.value)
    if (!Number.isFinite(size)) continue
    if ((p.accession === 'IMS:1000046' && name !== 'pixel size') || name === 'pixel size x')
      x = size
    else if (name === 'pixel size y') y = size
    if (x !== undefined && y !== undefined) break
  }
  return { pixelSizeX: x, pixelSizeY: y }
}
