import { buildLUT } from '@/shared/viz/colormapLut'
import { computeFitTransform, type FitTransform } from './fitTransform'
import {
  CHANNEL_BACKGROUND,
  blendChannelImage,
  createRangeCache,
  type BlendChannel,
} from './ionChannelBlend'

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
      pixels[offset] = 10
      pixels[offset + 1] = 10
      pixels[offset + 2] = 15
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
  overlayData: Uint8ClampedArray | null
  overlayWidth: number
  overlayHeight: number
  /** Multi-ion overlay: visible, loaded channels. When `channelsMode` is on and
   *  this is non-empty, the base image is the additive channel composite
   *  instead of the single `matrix` + colormap path. */
  channels?: (BlendChannel & { mz?: number })[]
  /** Whether the multi-ion overlay is currently active. */
  channelsMode?: boolean
  /** Active view mask (1 = keep) of the ROI-only view. */
  roiMask?: Uint8Array | null
  /** Selected-ROI highlight (RGBA, ion-grid sized). Drawn as a SECOND overlay
   *  layer, independent of `overlayData` — that one is mutually exclusive
   *  between UMAP/KMeans/comparison, whereas ROI highlighting must be able to
   *  coexist with any of them. */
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

/** Each consumer owns its scratch canvases. No mounted component required. */
export function createIonRenderer() {
  // State (module-internal cache, not exposed)
  let cachedData: Float32Array | null = null
  let cachedP1 = 0
  let cachedP95 = 1
  // Cached offscreen canvas — reused across renders
  let offscreen: HTMLCanvasElement | null = null
  // Cached 1:1 canvas for the overlay, so each overlay pixel composites once
  let overlayCanvas: HTMLCanvasElement | null = null
  // Cached canvas for the ROI highlight layer. Kept separate from overlayCanvas
  // so the two layers' sizes never thrash one another.
  let roiOverlayCanvas: HTMLCanvasElement | null = null
  // Cached ImageData buffer for the offscreen canvas — reused while dims match
  let imageData: ImageData | null = null
  // Per-matrix P1–P95 cache for the multi-channel blend (keyed by Float32Array
  // identity, so removed channels become GC-eligible).
  const channelRangeCache = createRangeCache()

  function updateCachedData(data: Float32Array) {
    if (cachedData === data) return
    cachedData = data
    // Sort a Float32Array copy with the native typed-array numeric sort —
    // identical ordering to (a, b) => a - b for the finite, non-negative
    // intensity values handled here, without per-comparison JS callbacks.
    const sorted = data.slice().sort()
    cachedP1 = sorted[Math.floor(sorted.length * 0.01)] ?? sorted[0] ?? 0
    cachedP95 = sorted[Math.floor(sorted.length * 0.95)] ?? sorted[sorted.length - 1] ?? 1
  }

  /**
   * Draw the ion image (and overlay) into a context. With transparentBg the
   * dark backdrop is skipped: zero-intensity pixels and the letterbox area
   * stay transparent, for PNG export without a background color.
   */
  function drawScene(
    ctx: CanvasRenderingContext2D,
    opts: IonScene,
    W: number,
    H: number,
    transparentBg: boolean,
    transform?: FitTransform,
  ) {
    const cols = opts.matrixCols
    const rows = opts.matrixRows
    if (!cols || !rows) return

    const channels = opts.channels ?? []
    const useChannels = !!(opts.channelsMode && channels.length)
    const viewMask = opts.roiMask ?? null
    const data = opts.matrix
    if (!useChannels && (!data || !data.length)) return

    if (!useChannels && (opts.displayMin == null || opts.displayMax == null))
      updateCachedData(data!)

    ctx.imageSmoothingEnabled = false
    ctx.clearRect(0, 0, W, H)
    if (!transparentBg) {
      ctx.fillStyle = '#0a0a0f'
      ctx.fillRect(0, 0, W, H)
    }

    // Fit image into container with shared geometry (padding, scale, origin)
    const { scaleVal, drawW, drawH, ox, oy } = transform ?? computeFitTransform(W, H, cols, rows)

    // Render to 1:1 offscreen canvas — no anti-alias gaps, no cell expansion.
    if (!offscreen || offscreen.width !== cols || offscreen.height !== rows) {
      offscreen = document.createElement('canvas')
      offscreen.width = cols
      offscreen.height = rows
      imageData = null
    }
    const offCtx = offscreen.getContext('2d')!
    // Reuse the ImageData buffer while dimensions are unchanged; every pixel
    // is rewritten below (background pre-fill + value pass) before putImageData.
    if (!imageData) imageData = offCtx.createImageData(cols, rows)
    const buf = imageData.data

    if (useChannels) {
      // Multi-ion overlay: one additive composite of every visible channel,
      // each normalized by its own P1–P95 (see ionChannelBlend). Colormap,
      // gamma and the display-range controls deliberately do NOT apply here —
      // they are greyed out while the overlay is active.
      const blended = blendChannelImage(channels, cols, rows, {
        background: transparentBg ? null : CHANNEL_BACKGROUND,
        mask: viewMask,
        rangeCache: channelRangeCache,
      })
      buf.set(blended)
    } else {
      const dispMin = opts.displayMin ?? cachedP1
      const dispMax = opts.displayMax ?? cachedP95
      paintIonPixels(buf, data!, opts, dispMin, dispMax, viewMask, transparentBg)
    }
    offCtx.putImageData(imageData, 0, 0)
    // Blit offscreen → main canvas: drawImage handles DPR, centering, scaling.
    ctx.drawImage(offscreen, ox, oy, drawW, drawH)

    // Overlay: paint the RGBA buffer into its own 1:1 canvas, then blit once.
    // The old per-pixel fillRect used ceil(scaleVal)-sized rects at
    // floor(c*scaleVal) origins, so with a fractional scale adjacent rects
    // overlapped and semi-transparent pixels were composited TWICE in the
    // overlap - visible as darker stripes / uneven opacity. putImageData keeps
    // every pixel independent, and the single drawImage composites each
    // overlay pixel over the ion image exactly once.
    const blitCtx = { ctx, cols, rows, viewMask, ox, oy, scaleVal, drawW, drawH }
    overlayCanvas = blitOverlay(overlayCanvas, blitCtx, {
      data: opts.overlayData,
      ow: opts.overlayWidth,
      oh: opts.overlayHeight,
    })

    // ROI highlight: a second, independent layer so it coexists with the
    // UMAP/KMeans/comparison overlay above. Its grid always matches the ion
    // image, so cols/rows double as its dimensions.
    roiOverlayCanvas = blitOverlay(roiOverlayCanvas, blitCtx, {
      data: opts.roiHighlightData ?? null,
      ow: cols,
      oh: rows,
    })
  }

  /**
   * Blit one RGBA overlay buffer onto the main context through a dedicated
   * 1:1 canvas. Each layer passes its own cached canvas (`cached`) so two
   * layers of different sizes never thrash a shared one. Returns the canvas to
   * cache back, or the previous value when there is nothing to draw.
   */
  function blitOverlay(
    cached: HTMLCanvasElement | null,
    scene: {
      ctx: CanvasRenderingContext2D
      cols: number
      rows: number
      viewMask: Uint8Array | null
      ox: number
      oy: number
      drawW: number
      drawH: number
      scaleVal: number
    },
    layer: { data: Uint8ClampedArray | null; ow: number; oh: number },
  ): HTMLCanvasElement | null {
    const { ctx, cols, rows, viewMask, ox, oy, drawW, drawH, scaleVal } = scene
    const { data, ow, oh } = layer
    if (!data || !ow || !oh || data.length !== ow * oh * 4) return cached
    let target = cached
    if (!target || target.width !== ow || target.height !== oh) {
      target = document.createElement('canvas')
      target.width = ow
      target.height = oh
    }
    const oCtx = target.getContext('2d')!
    const oData = oCtx.createImageData(ow, oh)
    oData.data.set(data)
    if (viewMask && ow === cols && oh === rows) {
      for (let i = 0; i < viewMask.length; i++) {
        if (!viewMask[i]) oData.data[i * 4 + 3] = 0
      }
    }
    oCtx.putImageData(oData, 0, 0)
    ctx.drawImage(
      target,
      ox,
      oy,
      ow === cols ? drawW : Math.floor(ow * scaleVal),
      oh === rows ? drawH : Math.floor(oh * scaleVal),
    )
    return target
  }

  function dispose() {
    offscreen = null
    overlayCanvas = null
    roiOverlayCanvas = null
    imageData = null
    cachedData = null
  }
  return { drawScene, dispose }
}
