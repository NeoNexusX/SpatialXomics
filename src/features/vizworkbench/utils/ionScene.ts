import { buildLUT } from '@/shared/viz/colormapLut'
import { canvas2d } from '@/shared/utils/canvas'
import { computeFitTransform, type FitTransform } from './fitTransform'
import {
  blendChannelImage,
  computeChannelRange,
  createRangeCache,
  type BlendChannel,
} from './ionChannelBlend'
import { rgbCss, type RGB } from './regionPalette'

/** Backdrop of the ion image: empty pixels and the space around the grid. */
export const IMAGE_BACKGROUND: RGB = { r: 0x0a, g: 0x0a, b: 0x0f }

// Use one transfer function for workbench pixels, screenshots and tool images.
// Normalize in the raw display window, apply gamma, then the optional log curve.
export function paintIonPixels(
  pixels: Uint8ClampedArray,
  matrix: Float32Array,
  display: Pick<IonScene, 'colormap' | 'gamma' | 'intensityScale'>,
  min: number,
  max: number,
  mask?: Uint8Array | null,
  transparent = false,
) {
  const lut = buildLUT(display.colormap)
  const range = max - min || 1
  const log = display.intensityScale === 'log'
  const denominator = Math.log1p(9)
  // A reused buffer must not retain trailing pixels from a previous matrix.
  for (let i = 0; i < pixels.length / 4; i++) {
    const value = matrix[i]!
    const offset = i * 4
    if ((mask && !mask[i]) || value === 0 || !Number.isFinite(value)) {
      pixels[offset] = IMAGE_BACKGROUND.r
      pixels[offset + 1] = IMAGE_BACKGROUND.g
      pixels[offset + 2] = IMAGE_BACKGROUND.b
      pixels[offset + 3] = transparent ? 0 : 255
      continue
    }
    let norm = Math.min(1, Math.max(0, (value - min) / range))
    if (display.gamma !== 1) norm = Math.pow(norm, display.gamma)
    if (log) norm = Math.log1p(norm * 9) / denominator
    const color = lut[Math.round(norm * 255)]!
    pixels[offset] = color[0]
    pixels[offset + 1] = color[1]
    pixels[offset + 2] = color[2]
    pixels[offset + 3] = 255
  }
}

/** Pixel buffers are borrowed during rendering, never copied to a session. */
export interface IonScene {
  matrix: Float32Array | null
  matrixCols: number
  matrixRows: number
  colormap: string
  intensityScale: string
  gamma: number
  /** Omitted for the automatic P1–P95 range. */
  displayMin?: number
  displayMax?: number
  /** Multi-ion overlay: visible, loaded channels. When `channelsMode` is on and
   *  this is non-empty, the base image is the additive channel composite
   *  instead of the single `matrix` + colormap path. */
  channels?: (BlendChannel & { mz?: number })[]
  /** Whether the multi-ion overlay is currently active. */
  channelsMode?: boolean
  /** Active view mask (1 = keep) of the ROI-only view. */
  roiMask?: Uint8Array | null
  /** RGBA layers on the ion grid, drawn over the image in this order. UMAP and
   *  KMeans exclude each other, so they share one; the ROI highlight can be on
   *  top of either. */
  overlayData?: Uint8ClampedArray | null
  roiHighlightData?: Uint8ClampedArray | null
}

export interface IonViewport {
  scene: IonScene
  /** Random per scene, so a saved view never matches a scene after a reload. */
  identity: string
  width: number
  height: number
  zoom: number
  panX: number
  panY: number
}

/** Each consumer owns its scratch canvas. No mounted component required. */
export function createIonRenderer() {
  // One grid-sized canvas and pixel buffer serve every layer in turn: a layer is
  // written 1:1 and then scaled into place by a single drawImage, so neighbouring
  // semi-transparent cells never overlap at fractional scales.
  let scratch: {
    canvas: HTMLCanvasElement
    ctx: CanvasRenderingContext2D
    image: ImageData
  } | null = null
  const ranges = createRangeCache()

  function gridCanvas(cols: number, rows: number) {
    if (scratch?.canvas.width !== cols || scratch.canvas.height !== rows) {
      const { canvas, ctx } = canvas2d(cols, rows)
      scratch = { canvas, ctx, image: ctx.createImageData(cols, rows) }
    }
    return scratch
  }

  /**
   * Draw the ion image and its layers into a context. A transparent backdrop
   * leaves empty pixels and the space around the grid clear, for PNG export.
   */
  function drawScene(
    ctx: CanvasRenderingContext2D,
    scene: IonScene,
    W: number,
    H: number,
    transparent: boolean,
    transform?: FitTransform,
  ) {
    const { matrix, matrixCols: cols, matrixRows: rows, roiMask: mask } = scene
    const channels = scene.channelsMode ? (scene.channels ?? []) : []
    if (!cols || !rows || !(channels.length || matrix?.length)) return

    ctx.imageSmoothingEnabled = false
    ctx.clearRect(0, 0, W, H)
    if (!transparent) {
      ctx.fillStyle = rgbCss(IMAGE_BACKGROUND)
      ctx.fillRect(0, 0, W, H)
    }

    const { drawW, drawH, ox, oy } = transform ?? computeFitTransform(W, H, cols, rows)
    const grid = gridCanvas(cols, rows)
    const pixels = grid.image.data
    const blit = () => {
      grid.ctx.putImageData(grid.image, 0, 0)
      ctx.drawImage(grid.canvas, ox, oy, drawW, drawH)
    }

    if (channels.length) {
      // Each channel is normalized by its own P1–P95. Colormap, gamma and the
      // display range do not apply; their controls are disabled meanwhile.
      pixels.set(
        blendChannelImage(channels, cols, rows, {
          background: transparent ? null : IMAGE_BACKGROUND,
          mask,
          rangeCache: ranges,
        }),
      )
    } else if (matrix) {
      let { displayMin: min, displayMax: max } = scene
      if (min == null || max == null) {
        const auto = computeChannelRange(matrix, ranges)
        min ??= auto.p1
        max ??= auto.p95
      }
      paintIonPixels(pixels, matrix, scene, min, max, mask, transparent)
    }
    blit()

    for (const layer of [scene.overlayData, scene.roiHighlightData]) {
      if (layer?.length !== pixels.length) continue
      pixels.set(layer)
      if (mask) for (let i = 0; i < mask.length; i++) if (!mask[i]) pixels[i * 4 + 3] = 0
      blit()
    }
  }

  function dispose() {
    scratch = null
  }
  return { drawScene, dispose }
}
