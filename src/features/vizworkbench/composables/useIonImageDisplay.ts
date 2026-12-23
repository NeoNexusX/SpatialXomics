import { computed, reactive, ref, watch } from 'vue'
import { buildLUT, getColormapStops } from '@/shared/viz/colormapLut'
import type { ZarrSession } from './useZarrIonImage'

const DEFAULT_COLORMAP = 'inferno'

// One scan per image for its range, totals and non-zero percentile data.
// Sort a private typed buffer so the renderer keeps the original pixel order.
function imageStats(matrix: Float32Array | null) {
  const positive = new Float32Array(matrix?.length ?? 0)
  let count = 0
  let total = 0
  let min = Infinity
  let max = -Infinity
  if (matrix) {
    for (let i = 0; i < matrix.length; i++) {
      const value = matrix[i]!
      if (!Number.isFinite(value)) continue
      if (value > 0) positive[count++] = value
      total += value
      min = Math.min(min, value)
      max = Math.max(max, value)
    }
  }
  const sorted = positive.subarray(0, count).sort()
  return {
    sorted,
    total,
    min: min === Infinity ? 0 : min,
    max: max === -Infinity ? 0 : max,
    p95: sorted[Math.floor(count * 0.95)] ?? 1,
  }
}

/** Short intensity label for the range strip and the spectrum header. */
export function formatIonValue(value: number): string {
  if (value === 0) return '0'
  if (Math.abs(value) >= 1e6) return (value / 1e6).toFixed(1) + 'e6'
  if (Math.abs(value) >= 1e3) return (value / 1e3).toFixed(1) + 'e3'
  if (Math.abs(value) < 0.01) return value.toExponential(1)
  return value.toFixed(1)
}

/**
 * How the single image is drawn: colormap, intensity scale (TIC normalization
 * included), gamma and the display range. `matrix` is the image the page
 * shows; the ROI statistics and the collect tool read it too.
 */
export function useIonImageDisplay(zarr: ZarrSession) {
  const colormap = ref(DEFAULT_COLORMAP)
  // Keep the last usable scale during a TIC request and after a failure.
  const baseScale = ref('linear')
  const intensityScale = computed(() =>
    zarr.normalizationFactors && zarr.hasTic && !zarr.isProcessed ? 'tic' : baseScale.value,
  )
  const gamma = ref(1)

  /** The image divided by TIC while TIC normalization is on. Processed data already is a TIC image. */
  const matrix = computed(() => {
    const source = zarr.imageMatrix
    const factors = zarr.normalizationFactors
    if (!source || !factors || intensityScale.value !== 'tic') return source
    const result = new Float32Array(source.length)
    for (let i = 0; i < source.length; i++) {
      const denominator = factors[i]!
      result[i] = denominator > 0 ? source[i]! / denominator : 0
    }
    return result
  })

  // ---- Display range ----

  const stats = computed(() => imageStats(matrix.value))
  const globalMin = 0
  const sortedNonZero = computed(() => stats.value.sorted)
  const globalMax = computed(() => (stats.value.max > 0 ? stats.value.max : 1))
  const displayMin = ref(0)
  const displayMax = ref(1)
  /** User's manual display range as fractions of [globalMin, globalMax]
   *  (0..1; typed inputs may fall outside). Once set, a matrix change (m/z
   *  switch, TIC toggle) re-applies these fractions to the new data span
   *  instead of snapping back to the auto range - a max dragged to 100%
   *  stays at 100% of whatever loads next. Cleared by resetRange. */
  let userRange: { lo: number; hi: number } | null = null
  /** True while displayMin/displayMax are assigned programmatically
   *  (applyRange / the matrix watcher), so the recording watch below
   *  doesn't file those assignments as user input. */
  let applyingProgrammatic = false

  const span = computed(() => globalMax.value - globalMin || 1)

  const gradientCss = computed(() => {
    const stops = getColormapStops(colormap.value).map((color) => `rgb(${color.join(' ')})`)
    const darkest = stops[0]!
    const brightest = stops[stops.length - 1]!
    const lo = ((displayMin.value - globalMin) / span.value) * 100
    const hi = ((displayMax.value - globalMin) / span.value) * 100
    const inner = stops
      .map((color, index) => {
        const pct = lo + ((hi - lo) * index) / (stops.length - 1)
        return `${color} ${pct}%`
      })
      .join(', ')
    return `linear-gradient(to top, ${darkest} 0%, ${darkest} ${lo}%, ${inner}, ${brightest} ${hi}%, ${brightest} 100%)`
  })

  const intensityHistogram = computed(() => {
    const bins = 10
    const hist: number[] = new Array(bins).fill(0)
    const values = matrix.value
    if (!values) return hist
    const range = globalMax.value
    for (let i = 0; i < values.length; i++) {
      const value = values[i]!
      if (!Number.isFinite(value)) continue
      const index = Math.min(bins - 1, Math.max(0, Math.floor((value / range) * bins)))
      hist[index] = (hist[index] ?? 0) + 1
    }
    return hist
  })

  const imageInfo = computed(() => {
    const values = matrix.value
    if (!values || !values.length) {
      return { pixels: '--', nonZero: '--', totalIon: '--' }
    }
    const { sorted, total } = stats.value
    return {
      pixels: `${zarr.ionCols} × ${zarr.ionRows}`,
      nonZero: ((sorted.length / values.length) * 100).toFixed(1) + '%',
      totalIon: total.toExponential(2),
    }
  })

  /** Finite min – max of the image, for the spectrum header. */
  const intensityRange = computed(() => {
    if (!matrix.value) return '--'
    return `${formatIonValue(stats.value.min)} – ${formatIonValue(stats.value.max)}`
  })

  /** Reuse percentile data on reset and preserve the relative range on image changes. */
  function applyRange() {
    applyingProgrammatic = true
    displayMin.value = userRange ? globalMin + userRange.lo * span.value : globalMin
    displayMax.value = userRange ? globalMin + userRange.hi * span.value : stats.value.p95
    applyingProgrammatic = false
  }

  function resetRange() {
    userRange = null
    applyRange()
  }

  watch(stats, applyRange, { immediate: true, flush: 'sync' })

  // Record manual display-range edits (strip drag / click / numeric input) as
  // fractions of the current global range. Sync flush so the programmatic
  // flag above is still set when applyRange's assignments pass through here.
  watch(
    [displayMin, displayMax],
    ([lo, hi]) => {
      if (applyingProgrammatic) return
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) return
      userRange = { lo: (lo - globalMin) / span.value, hi: (hi - globalMin) / span.value }
    },
    { flush: 'sync' },
  )

  // ---- Controls ----

  function setColormap(value: string) {
    colormap.value = value
  }

  function setGamma(value: number) {
    gamma.value = value
  }

  function setDisplayMin(value: number) {
    displayMin.value = value
  }

  function setDisplayMax(value: number) {
    displayMax.value = value
  }

  /** TIC normalization loads its factors on demand; the other scales switch at once. */
  async function setIntensityScale(value: string) {
    if (value === 'tic') return zarr.loadNormalization()
    baseScale.value = value
    zarr.clearNormalization()
  }

  // ---- TIC 图层：预计算 TIC 栅格按当前色图着色成 RGBA 覆盖层 ----
  // 与底下 m/z 图同为强度热图；全不透明直接覆盖在当前离子图上，换色图即时重着色。

  /** TIC 自身的动态范围：正值像素的 p95，与主图自动显示范围同口径。 */
  const ticStats = computed(() => imageStats(zarr.ticOverlayRaster))

  /** TIC 图层的 RGBA 覆盖层；栅格未加载或图层关闭时为 null。 */
  const ticOverlayData = computed<Uint8ClampedArray | null>(() => {
    const raster = zarr.ticOverlayRaster
    if (!raster || !zarr.ticOverlayVisible) return null
    const max = ticStats.value.p95
    if (!(max > 0)) return null
    const lut = buildLUT(colormap.value)
    const rgba = new Uint8ClampedArray(raster.length * 4)
    for (let i = 0; i < raster.length; i++) {
      const value = raster[i]!
      if (!(value > 0)) continue // 背景 / 未采集像素保持透明
      const [r, g, b] = lut[Math.round(Math.min(1, value / max) * 255)]!
      const off = i * 4
      rgba[off] = r
      rgba[off + 1] = g
      rgba[off + 2] = b
      rgba[off + 3] = 255
    }
    return rgba
  })

  /** Default colormap, linear scale, gamma 1 and the automatic range. */
  function reset() {
    colormap.value = DEFAULT_COLORMAP
    baseScale.value = 'linear'
    gamma.value = 1
    zarr.clearNormalization()
    resetRange()
  }

  return reactive({
    colormap,
    intensityScale,
    gamma,
    matrix,
    globalMin,
    globalMax,
    displayMin,
    displayMax,
    sortedNonZero,
    gradientCss,
    intensityHistogram,
    imageInfo,
    intensityRange,
    setColormap,
    setIntensityScale,
    setGamma,
    setDisplayMin,
    setDisplayMax,
    resetRange,
    reset,
    // TIC 图层
    ticOverlayData,
  })
}

export type IonImageDisplay = ReturnType<typeof useIonImageDisplay>
