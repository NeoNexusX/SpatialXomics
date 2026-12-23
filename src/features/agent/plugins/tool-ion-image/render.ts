import type { IonBounds } from '@/features/vizworkbench/utils/ionBounds'
import { paintIonPixels } from '@/features/vizworkbench/utils/ionScene'
import { overlayCanvas, overlayPixels } from '@/features/vizworkbench/utils/overlayRaster'
import { canvas2d } from '@/shared/utils/canvas'
import type { ToolImage } from '../llm'

export interface IonRaster {
  matrix: Float32Array
  width: number
  height: number
  label: string
  /**
   * 请求里的目标序号（1 基）。有目标取不到图时，成功数组的下标会和 summaries /
   * failures 的编号错开，拼图上的 #N 必须沿用请求序号才对得上证据。
   */
  panel?: number
}

export interface RenderOptions {
  colormap: string
  scale: string
  gamma: number
  display: string
  normalize: string
  layout: string
  columns: number
  width: number
  /** 显式显示范围 [min,max]；缺省按 display 从矩阵推导（get_ion 复刻用户真实范围用） */
  range?: [number, number]
  bounds?: IonBounds
}

export function displayRange(images: IonRaster[], display: string): [number, number] {
  if (display === 'max') {
    let max = 0
    for (const image of images)
      for (const value of image.matrix) if (Number.isFinite(value) && value > max) max = value
    return [0, max]
  }
  const sampled: number[] = []
  for (const image of images) {
    const stride = Math.max(1, Math.ceil(image.matrix.length / 10000))
    for (let i = 0; i < image.matrix.length; i += stride) {
      const value = image.matrix[i]!
      if (Number.isFinite(value) && value > 0) sampled.push(value)
    }
  }
  sampled.sort((a, b) => a - b)
  const percentile = (p: number) =>
    sampled[Math.min(sampled.length - 1, Math.floor(sampled.length * p))] ?? 0
  return display === 'p1p95' ? [percentile(0.01), percentile(0.95)] : [0, percentile(0.99)]
}

function pngImage(canvas: HTMLCanvasElement, label: string): ToolImage {
  return {
    dataUrl: canvas.toDataURL('image/png'),
    mime: 'image/png',
    width: canvas.width,
    height: canvas.height,
    label,
  }
}

/** UMAP / KMeans 的栅格和前景；前景不看颜色，黑色像素也可能有效 */
export interface OverlayRaster {
  width: number
  height: number
  rgb: Uint8Array
  mask: Uint8Array
}

/** 叠加图图例项：色块用簇色，label 为 "#<id> (<count> px)" 一类文本。 */
export interface OverlayLegendItem {
  color: readonly [number, number, number]
  label: string
}

const LEGEND_ROW_HEIGHT = 18
const LEGEND_FONT = '11px sans-serif'
const LEGEND_SWATCH = 10
const LEGEND_PAD = 8
/** 图例带最小宽度：小尺寸栅格（如 2×1）放大后画布仍很窄，保证图例可读。 */
const LEGEND_MIN_BAND_WIDTH = 360

/**
 * 图例带布局（纯函数）：每行 ≤3 项，>12 项截断为 "+N more"。
 * 返回每个格子的左上坐标（相对图例带原点）、色块（null = 纯文本）与带高。
 */
function legendLayout(
  items: readonly OverlayLegendItem[],
  width: number,
): {
  cells: { x: number; y: number; swatch: readonly [number, number, number] | null; label: string }[]
  height: number
} {
  const column = width / 3
  const shown = items.slice(0, 12)
  const place = (
    index: number,
    label: string,
    swatch: readonly [number, number, number] | null,
  ) => ({
    x: Math.floor((index % 3) * column) + LEGEND_PAD,
    y: Math.floor(index / 3) * LEGEND_ROW_HEIGHT + 4,
    swatch,
    label,
  })
  const cells = shown.map((item, index) => place(index, item.label, item.color))
  const hidden = items.length - shown.length
  if (hidden > 0) cells.push(place(shown.length, `+${hidden} more`, null))
  return { cells, height: Math.ceil(cells.length / 3) * LEGEND_ROW_HEIGHT + LEGEND_PAD }
}

/** 透明背景、最近邻放大的叠加图；有图例时在下方加一条图例带 */
export function renderOverlayImage(
  { width, height, rgb, mask }: OverlayRaster,
  label: string,
  legend: readonly OverlayLegendItem[] = [],
): ToolImage {
  const scale = Math.min(4, Math.max(1, Math.floor(640 / Math.max(width, height))))
  const overlay = overlayCanvas(overlayPixels(rgb, mask), width, height, scale)
  if (!legend.length) return pngImage(overlay, label)
  const bandWidth = Math.max(overlay.width, LEGEND_MIN_BAND_WIDTH)
  const layout = legendLayout(legend, bandWidth)
  const { canvas, ctx } = canvas2d(bandWidth, overlay.height + layout.height)
  ctx.drawImage(overlay, 0, 0)
  ctx.fillStyle = '#080808'
  ctx.fillRect(0, overlay.height, canvas.width, layout.height)
  ctx.font = LEGEND_FONT
  ctx.textBaseline = 'top'
  for (const { x, y, swatch, label: text } of layout.cells) {
    const top = overlay.height + y
    if (swatch) {
      ctx.fillStyle = `rgb(${swatch.join(', ')})`
      ctx.fillRect(x, top, LEGEND_SWATCH, LEGEND_SWATCH)
    }
    ctx.fillStyle = '#ffffff'
    ctx.fillText(text, swatch ? x + LEGEND_SWATCH + 4 : x, top)
  }
  return pngImage(canvas, label)
}

// ---- 单像素谱图（get_pixel_spectrum 附图） ----

export interface SpectrumPlotPeak {
  mz: number
  intensity: number
}

const SPECTRUM_PLOT_WIDTH = 768
const SPECTRUM_PLOT_HEIGHT = 384
const SPECTRUM_MAX_PEAKS = 2000
/** 窗口峰高亮匹配容差（±1e-4 m/z） */
export const SPECTRUM_HIGHLIGHT_TOLERANCE = 1e-4

/** 高亮判定：mz 与任一 highlightMz 之差 ≤ 1e-4。 */
function isSpectrumHighlight(mz: number, highlightMzs: readonly number[] | undefined): boolean {
  if (!highlightMzs?.length) return false
  return highlightMzs.some((target) => Math.abs(target - mz) <= SPECTRUM_HIGHLIGHT_TOLERANCE)
}

/** 绘制峰选择（纯函数）：≤2000 全画；超出按强度降序取前 2000，高亮集始终保留。 */
function selectPlotPeaks(
  peaks: readonly SpectrumPlotPeak[],
  highlightMzs: readonly number[] | undefined,
): SpectrumPlotPeak[] {
  if (peaks.length <= SPECTRUM_MAX_PEAKS) return [...peaks]
  const highlighted = peaks.filter((peak) => isSpectrumHighlight(peak.mz, highlightMzs))
  const rest = peaks
    .filter((peak) => !isSpectrumHighlight(peak.mz, highlightMzs))
    .sort((a, b) => b.intensity - a.intensity)
    .slice(0, Math.max(0, SPECTRUM_MAX_PEAKS - highlighted.length))
  return [...rest, ...highlighted]
}

/** 棒状谱图 PNG：x=m/z 线性、y=强度归一；全谱 #9ca3af，highlightMzs 命中 #f59e0b。 */
export function renderSpectrumPlot(
  peaks: readonly SpectrumPlotPeak[],
  options: { label: string; highlightMzs?: number[] },
): ToolImage {
  const { canvas, ctx } = canvas2d(SPECTRUM_PLOT_WIDTH, SPECTRUM_PLOT_HEIGHT)
  ctx.fillStyle = '#080808'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const drawn = selectPlotPeaks(peaks, options.highlightMzs)
  const mzMin = Math.min(...drawn.map((peak) => peak.mz))
  const mzMax = Math.max(...drawn.map((peak) => peak.mz))
  const maxIntensity = Math.max(...drawn.map((peak) => peak.intensity))
  if (drawn.length > 0 && Number.isFinite(mzMin) && maxIntensity > 0) {
    const left = 8
    const right = canvas.width - 8
    const top = 18
    const bottom = canvas.height - 14
    const span = mzMax - mzMin || 1
    const x = (mz: number) => left + ((mz - mzMin) / span) * (right - left)
    const y = (intensity: number) => bottom - (intensity / maxIntensity) * (bottom - top)
    ctx.lineWidth = 1
    for (const peak of drawn) {
      ctx.strokeStyle = isSpectrumHighlight(peak.mz, options.highlightMzs) ? '#f59e0b' : '#9ca3af'
      const px = x(peak.mz)
      ctx.beginPath()
      ctx.moveTo(px, bottom)
      ctx.lineTo(px, y(peak.intensity))
      ctx.stroke()
    }
    ctx.font = '11px sans-serif'
    ctx.fillStyle = '#d1d5db'
    ctx.textBaseline = 'top'
    ctx.textAlign = 'left'
    ctx.fillText(`m/z ${mzMin.toFixed(3)} – ${mzMax.toFixed(3)}`, left, 4)
    ctx.textAlign = 'right'
    ctx.fillText(`max intensity ${maxIntensity.toPrecision(6)}`, right, 4)
  }
  return pngImage(canvas, options.label)
}

export function renderIonImages(
  images: IonRaster[],
  options: RenderOptions,
): { images: ToolImage[]; description: string } {
  if (!images.length) throw new Error('No images to render')
  const shared =
    options.range ??
    (options.normalize === 'shared' ? displayRange(images, options.display) : undefined)
  const ranges = images.map((image) => shared ?? displayRange([image], options.display))
  const montage = options.layout === 'montage'
  const columns = montage ? Math.min(options.columns, images.length) : 1
  const rows = montage ? Math.ceil(images.length / columns) : 1
  // Limit final montage dimensions as well as individual panels.
  // 单图标题交给 Markdown figcaption；拼图只保留短序号，避免长标题在画布里截断。
  const labelHeight = montage ? 22 : 0
  const size = (image: IonRaster) => {
    const bounds = options.bounds ?? { left: 0, top: 0, width: image.width, height: image.height }
    const ratio = Math.min(
      options.width / Math.max(bounds.width, bounds.height),
      Math.floor(1536 / columns) / bounds.width,
      (Math.floor(1536 / rows) - labelHeight) / bounds.height,
    )
    return {
      bounds,
      width: Math.max(1, Math.round(bounds.width * ratio)),
      height: Math.max(1, Math.round(bounds.height * ratio)),
    }
  }
  const panels = images.map((image, index) => {
    const raw = canvas2d(image.width, image.height)
    const data = raw.ctx.createImageData(image.width, image.height)
    const [min, max] = ranges[index]!
    paintIonPixels(
      data.data,
      image.matrix,
      { colormap: options.colormap, gamma: options.gamma, intensityScale: options.scale },
      min,
      max,
    )
    raw.ctx.putImageData(data, 0, 0)
    const { bounds, width, height } = size(image)
    const panel = canvas2d(width, height + labelHeight)
    panel.ctx.fillStyle = '#080808'
    panel.ctx.fillRect(0, 0, panel.canvas.width, panel.canvas.height)
    panel.ctx.imageSmoothingEnabled = false
    panel.ctx.drawImage(
      raw.canvas,
      bounds.left,
      bounds.top,
      bounds.width,
      bounds.height,
      0,
      labelHeight,
      width,
      height,
    )
    if (montage) {
      panel.ctx.fillStyle = '#ffffff'
      panel.ctx.font = '12px sans-serif'
      panel.ctx.textAlign = 'center'
      panel.ctx.textBaseline = 'middle'
      panel.ctx.fillText(`#${image.panel ?? index + 1}`, width / 2, labelHeight / 2)
    }
    return panel.canvas
  })
  let canvases = panels
  if (montage) {
    const cellWidth = Math.max(...panels.map((panel) => panel.width))
    const cellHeight = Math.max(...panels.map((panel) => panel.height))
    const sheet = canvas2d(columns * cellWidth, rows * cellHeight)
    panels.forEach((panel, index) =>
      sheet.ctx.drawImage(
        panel,
        (index % columns) * cellWidth,
        Math.floor(index / columns) * cellHeight,
      ),
    )
    canvases = [sheet.canvas]
  }
  return {
    images: canvases.map((canvas, index) =>
      pngImage(
        canvas,
        montage ? images.map((image) => image.label).join(' | ') : images[index]!.label,
      ),
    ),
    description: `${options.colormap}, ${options.scale}, gamma=${options.gamma}, ${options.normalize} ${options.display}; ranges ${ranges.map((range, i) => `#${images[i]!.panel ?? i + 1} ${range[0]}–${range[1]}`).join(', ')}. Color encodes ion intensity. Rows run top to bottom, columns left to right.${montage ? ' Montage panel indices are the requested target numbers, matching the #N summaries; unavailable targets leave a gap in the numbering.' : ''}`,
  }
}
