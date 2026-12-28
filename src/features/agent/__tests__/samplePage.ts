/**
 * 固定的示例结果页：64×48 像素、3 个离子、12 行注释、KMeans 和 UMAP。
 * e2e/tools.offline.spec.ts 在浏览器里用它抓取工具输出。放在 src 下，接口变了类型检查会报错
 */

import { registerContextProviders } from '../bridge/analysisContext'
import type { AnnotationRow } from '../bridge/analysisTypes'
import * as zarr from '@/services/zarr/zarrSharedState'
import type { MetadataAttrs, PixelSpectrum } from '@/services/zarr/types/zarr'
import type { ZarrStore } from '@/services/zarr/zarrStore'

const grid = { width: 64, height: 48 }
const pixels = grid.width * grid.height
const axis = Float64Array.of(180.0634, 744.5252, 796.5854)

/** 按像素坐标（0 起）生成一张图 */
const image = (value: (x: number, y: number) => number) =>
  Float32Array.from({ length: pixels }, (_, i) => value(i % grid.width, Math.floor(i / grid.width)))

/** 一个高斯斑点，加一点低幅纹理，分位数不至于全是 0 */
const spot = (cx: number, cy: number, sigma: number, peak: number) =>
  image(
    (x, y) =>
      peak * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * sigma ** 2)) +
      ((x * 7 + y * 13) % 11),
  )
const ions = [spot(18, 14, 6, 1200), spot(44, 30, 8, 900), spot(50, 12, 5, 400)]

const sum = (indices: number[]) =>
  Float32Array.from({ length: pixels }, (_, i) =>
    indices.reduce((total, index) => total + ions[index]![i]!, 0),
  )

const spectrumAt = (pixelIndex: number): PixelSpectrum => ({
  pixelIndex,
  x: (pixelIndex % grid.width) + 1,
  y: Math.floor(pixelIndex / grid.width) + 1,
  mz: axis,
  intensity: Float32Array.from(ions, (ion) => ion[pixelIndex]!),
})

const store: Pick<
  ZarrStore,
  'getSummedIonImageByMzIndices' | 'getPixelSpectrum' | 'findPixelByXY'
> = {
  getSummedIonImageByMzIndices: async (indices) => sum(indices),
  getPixelSpectrum: async (pixelIndex) => spectrumAt(pixelIndex),
  findPixelByXY: async (x, y) =>
    x >= 1 && x <= grid.width && y >= 1 && y <= grid.height ? (y - 1) * grid.width + x - 1 : -1,
}

const attrs: MetadataAttrs = {
  name: 'mouse-brain-example',
  filename: 'mouse-brain-example.imzML',
  spectrum_count_num: pixels,
  pixel_size_horizontal: 50,
  pixel_size_vertical: 50,
  instrument_model: 'timsTOF fleX',
  analyzer: 'TOF',
  ionisation_source: 'MALDI',
  polarity: 'Positive',
  organism: 'Mouse (Mus musculus)',
  organism_part: 'Brain',
  sample_stabilization: 'Fresh frozen',
  maldi_matrix: 'DHB (2,5-Dihydroxybenzoic acid)',
  spectrum_mode: 'centroid',
  storage_mode: 'continuous',
}

const molecules: [name: string, formula: string, adduct: string, obsMz: number][] = [
  ['D-Glucose', 'C6H12O6', '[M+H]+', 180.0631],
  ['D-Fructose', 'C6H12O6', '[M+H]+', 180.0633],
  ['Linoleic acid', 'C18H32O2', '[M-H]-', 279.2329],
  ['PC(32:0)', 'C40H80NO8P', '[M+H]+', 734.5694],
  ['SM(d18:1/18:0)', 'C41H83N2O6P', '[M+H]+', 731.6061],
  ['Cholesterol', 'C27H46O', '[M+H-H2O]+', 369.3516],
  ['Trehalose', 'C12H22O11', '[M+H]+', 341.1084],
  ['Glutathione', 'C10H17N3O6S', '[M+H]+', 307.0838],
  ['Adenosine triphosphate', 'C10H16N5O13P3', '[M-H]-', 506.995],
  ['Citric acid', 'C6H8O7', '[M-H]-', 191.0197],
  ['Glutamine', 'C5H10N2O3', '[M-H]-', 145.0614],
  ['Oleic acid', 'C18H34O2', '[M-H]-', 281.2486],
]

const rows = molecules.map(([name, formula, adduct, obsMz], index): AnnotationRow => {
  const rank = index + 1
  const origin = rank % 3 === 0 ? 'exogenous' : 'endogenous'
  const spatial = rank <= 2
  return {
    id: rank,
    rank,
    name,
    origin,
    candidates: [
      { id: `HMDB${String(rank).padStart(7, '0')}`, name, origin },
      ...(rank === 1
        ? [{ id: 'HMDB0000516', name: 'beta-D-Glucose', origin: 'endogenous' as const }]
        : []),
    ],
    formula,
    adduct,
    theoMz: obsMz + 0.0004,
    obsMz,
    errPpm: 0.54,
    intensity: 2400 - rank * 37,
    massScore: 0.92,
    adductFit: 0.81,
    chaos: spatial ? 0.64 : null,
    spatialScore: spatial ? 0.7 : null,
    totalScore: 0.9 - rank * 0.02,
    q: 0.012,
    siblings: rank === 1 ? [{ adduct: '[M+Na]+', obsMz: 202.045, rank: 4 }] : [],
    samePeak: rank === 1 ? [{ name: 'D-Fructose', adduct: '[M+H]+', origin: 'endogenous' }] : [],
  }
})

const colors: [number, number, number][] = [
  [31, 119, 180],
  [255, 127, 14],
  [44, 160, 44],
  [214, 39, 40],
  [148, 103, 189],
]
/** 从左到右均分成几条竖带，每带一个簇 */
const labels = Int32Array.from(image((x) => Math.floor((x * colors.length) / grid.width)))

const weights = { mass: 0.6, adduct: 0.1, spatial: 0.3 }
const range = { displayMin: 0, displayMax: 900, globalMin: 0, globalMax: 910 }

export function showSamplePage(): void {
  zarr.setZarrStore(store as ZarrStore)
  zarr.dataModeRef.value = 'continuous'
  zarr.ionDims.value = grid
  zarr.mzAxisRef.value = axis
  zarr.metadataAttrsRef.value = attrs
  zarr.polarityRef.value = 'positive'
  zarr.meanSpectrumRef.value = Float32Array.of(2400.5, 1500, 640.25)
  zarr.ticMatrix.value = sum([0, 1, 2])
  zarr.pixelSpectrum.value = spectrumAt(15 * grid.width + 18)

  registerContextProviders({
    pageHeader: () => ({ datasetName: attrs.name!, status: 'completed' }),
    datasetInfo: () => ({
      attrs,
      acquisition: { polarity: 'positive', ionSource: 'MALDI', analyzer: 'TOF' },
      sourceFile: {
        filename: attrs.filename,
        organism: 'Mouse (Mus musculus)',
        organismPart: 'Brain',
        condition: 'Control',
      },
      methods: ['baseline removal', 'peak picking (centroid)'],
      displayRange: range,
      imageInfo: {
        pixels: String(pixels),
        pixelSize: '50 × 50 µm',
        displayedImage: { nonZero: '2901', intensitySum: '1.2e6' },
      },
    }),
    selectedIon: () => ({
      ...grid,
      mz: axis[1]!,
      tolerance: 0.01,
      matrix: ions[1]!,
      view: {
        mz: axis[1]!,
        tolerance: 0.01,
        dataMode: 'continuous',
        display: { colormap: 'viridis', intensityScale: 'linear', gamma: 1, ...range },
        spectrum: { view: 'mean', selectedPixel: null },
        roi: { confirmed: 2, selected: 1 },
        masks: { imported: 0 },
      },
    }),
    annotations: () => ({
      count: rows.length,
      rows: () => rows,
      weights,
      panel: () => ({
        summary: {
          peaks: 44,
          ions: rows.length,
          molecules: rows.length,
          qCounts: { q05: rows.length, q10: rows.length, q20: rows.length },
          decoy: { replicates: 20, ions: 240 },
          spatial: { total: rows.length, done: rows.length },
          timingMs: 1200,
        },
        conditions: {
          tolValue: 10,
          tolUnit: 'ppm',
          cutPct: 0,
          spatialPct: 50,
          polarityOverride: null,
          adductOverrides: {},
          scoreRatio: weights,
        },
        filters: {
          qLevel: 'all',
          adductFilter: [],
          siblingsOnly: false,
          moleculeFilter: null,
          searchQuery: '',
          sortKey: 'total',
          sortReverse: false,
        },
        visibleRows: rows.length,
        runState: 'done',
        dbInfo: { label: 'HMDB', count: 114000 },
        peakStats: { axis: 44, nonZero: 42, kept: 44 },
      }),
    }),
    kmeans: () => ({
      k: colors.length,
      clusters: colors.map((color, id) => ({
        id,
        color,
        count: labels.filter((label) => label === id).length,
      })),
      selectedIds: [0, 2],
      computing: false,
      visible: true,
      raster: {
        ...grid,
        labels,
        rgb: Uint8Array.from([...labels].flatMap((label) => colors[label]!)),
      },
    }),
    umap: () => ({
      ready: true,
      visible: true,
      computing: false,
      error: null,
      grid,
      raster: {
        ...grid,
        // 颜色随位置渐变，左侧四列没有嵌入点
        rgb: Uint8Array.from(
          { length: pixels * 3 },
          (_, i) => [((i / 3) % grid.width) * 4, Math.floor(i / 3 / grid.width) * 5, 160][i % 3]!,
        ),
        occupancy: Uint8Array.from(image((x) => (x < 4 ? 0 : 1))),
      },
    }),
  })
}
