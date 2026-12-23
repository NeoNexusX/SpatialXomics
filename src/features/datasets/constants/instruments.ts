import type { ANALYZERS, ION_SOURCES } from './datasetMetadata'

type Defaults = [
  analyzer: Exclude<(typeof ANALYZERS)[number], 'Other'>,
  ionSource: Exclude<(typeof ION_SOURCES)[number], 'Other'>,
  ...accessions: `MS:${number}`[],
]

// 编号取自 PSI-MS 词表，没有就不写。
// 电离源仅为常见 MSI 配置的建议值。不能用于回填历史记录或覆盖文件中明确的采集参数。
const catalog = {
  Bruker: {
    'timsTOF fleX': ['Q-TOF', 'MALDI', 'MS:1003124'],
    'timsTOF fleX MALDI-2': ['Q-TOF', 'MALDI-2', 'MS:1003397'],
    rapifleX: ['TOF', 'MALDI', 'MS:1003122'],
    'rapifleX TOF/TOF': ['TOF/TOF', 'MALDI'],
    neofleX: ['TOF/TOF', 'MALDI', 'MS:1003476'],
    ultrafleXtreme: ['TOF/TOF', 'MALDI', 'MS:1001544'],
    'autoflex speed': ['TOF/TOF', 'MALDI', 'MS:1003460'],
    'autoflex maX': ['TOF', 'MALDI', 'MS:1003473'],
    solariX: ['FTICR', 'MALDI', 'MS:1001549'],
    'solariX XR': ['FTICR', 'MALDI', 'MS:1003465'],
    scimaX: ['FTICR', 'MALDI', 'MS:1003478'],
    timsMRMS: ['FTICR', 'MALDI', 'MS:1003995'],
  },
  'Thermo Fisher Scientific': {
    'Orbitrap Exploris 120': ['Orbitrap', 'AP-MALDI', 'MS:1003095'],
    'Orbitrap Exploris 240': ['Orbitrap', 'AP-MALDI', 'MS:1003094'],
    'Orbitrap Exploris 480': ['Orbitrap', 'AP-MALDI', 'MS:1003028'],
    'Q Exactive': ['Orbitrap', 'AP-MALDI', 'MS:1001911'],
    'Q Exactive Focus': ['Orbitrap', 'AP-MALDI', 'MS:1002993'],
    'Q Exactive Plus': ['Orbitrap', 'AP-MALDI', 'MS:1002634'],
    'Q Exactive HF': ['Orbitrap', 'AP-MALDI', 'MS:1002523'],
    'Q Exactive HF-X': ['Orbitrap', 'AP-MALDI', 'MS:1002877'],
    'Orbitrap Elite': ['Orbitrap', 'MALDI', 'MS:1001910'],
    'LTQ Orbitrap Velos': ['Orbitrap', 'MALDI', 'MS:1001742', 'MS:1003499'],
    'LTQ Orbitrap XL': ['Orbitrap', 'MALDI', 'MS:1000556', 'MS:1000639', 'MS:1003496'],
  },
  Shimadzu: {
    'iMScope TRIO': ['IT-TOF', 'AP-MALDI'],
    'iMScope QT': ['Q-TOF', 'AP-MALDI'],
    'iMScope QT (LCMS-9030)': ['Q-TOF', 'AP-MALDI'],
    'iMScope QT (LCMS-9050)': ['Q-TOF', 'AP-MALDI'],
    'MALDI-7090': ['TOF/TOF', 'MALDI', 'MS:1002382'],
    'MALDI-8020': ['TOF', 'MALDI', 'MS:1003558', 'MS:1003560'],
    'MALDI-8030': ['TOF', 'MALDI', 'MS:1003559', 'MS:1003561'],
  },
  Waters: {
    'SYNAPT XS': ['Q-TOF', 'DESI', 'MS:1003183'],
    'SYNAPT G2-Si': ['Q-TOF', 'DESI', 'MS:1002726', 'MS:1002727', 'MS:1003509'],
    'Cyclic IMS P20': ['Q-TOF', 'DESI', 'MS:1003989'],
    'SELECT SERIES Cyclic IMS': ['Q-TOF', 'DESI', 'MS:1003184'],
    'Xevo G2-XS QTof': ['Q-TOF', 'DESI', 'MS:1003252'],
    'Xevo G3 QTof': ['Q-TOF', 'DESI', 'MS:1003380'],
    'Xevo TQ Absolute': ['Quadrupole', 'DESI', 'MS:1003512'],
    'Xevo MRT': ['Q-MRT', 'DESI', 'MS:1000660'],
    'Xevo MRT P10': ['Q-MRT', 'DESI', 'MS:1003988'],
    'SELECT SERIES MRT': ['Q-MRT', 'DESI', 'MS:1003185'],
  },
} satisfies Record<string, Record<string, Defaults>>

const instruments = Object.entries(catalog).flatMap(([manufacturer, models]) =>
  Object.entries(models).map(([model, [analyzer, ionSource, ...accessions]]) => ({
    model,
    accessions: accessions as string[],
    manufacturer,
    analyzer,
    ionSource,
  })),
)
export const INSTRUMENT_MODELS = [...instruments.map((item) => item.model), 'Other']
const byModel = new Map(instruments.map((item) => [item.model.toLowerCase(), item]))

export function instrumentOf(value?: string | null) {
  return byModel.get((value ?? '').trim().toLowerCase())
}

const byAccession = new Map(instruments.flatMap((item) => item.accessions.map((id) => [id, item])))

export function instrumentByAccession(accession: string) {
  return byAccession.get(accession)
}

export function manufacturerOf(value: string) {
  return instrumentOf(value)?.manufacturer
}

/** 仅在用户主动选择型号时联动，打开编辑框、清空型号、自填和重置都不改其他字段。 */
export function fillInstrumentDefaults(
  form: { analyzer: string; ionisation_source: string },
  model: string,
) {
  const instrument = instrumentOf(model)
  if (!instrument) return
  form.analyzer = instrument.analyzer
  form.ionisation_source = instrument.ionSource
}

/** 旧 API 和旧 Zarr 把型号放在 analyzer 中。仅对完整型号拆分，保留未知文本。 */
export function readInstrument(model?: string | null, analyzer?: string | null) {
  const legacy = !model && instrumentOf(analyzer)
  return legacy
    ? { instrumentModel: legacy.model, analyzer: legacy.analyzer }
    : { instrumentModel: model ?? '', analyzer: analyzer ?? '' }
}
