import { onBeforeUnmount, type Ref } from 'vue'
import { canvas2d } from '@/shared/utils/canvas'
import { createIonRenderer, type IonScene } from '../utils/ionScene'

interface CanvasRendererOptions {
  canvasRef: Readonly<Ref<HTMLCanvasElement | null>>
  containerW: Readonly<Ref<number>>
  containerH: Readonly<Ref<number>>
  scene: Readonly<Ref<IonScene>>
}

export function useCanvasRenderer(opts: CanvasRendererOptions) {
  const { drawScene, dispose } = createIonRenderer()
  let renderRaf = 0

  function render() {
    const canvas = opts.canvasRef.value
    const W = opts.containerW.value
    const H = opts.containerH.value
    if (!canvas || !W || !H) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = W * dpr
    canvas.height = H * dpr

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawScene(ctx, opts.scene.value, W, H, false)
  }

  function scheduleRender() {
    renderRaf ||= requestAnimationFrame(() => {
      renderRaf = 0
      render()
    })
  }

  /**
   * Render the current scene onto a fresh canvas with a transparent
   * background, for PNG export without the dark backdrop. Returns null when
   * there is no data or container size yet.
   */
  function exportTransparentCanvas(): HTMLCanvasElement | null {
    const W = opts.containerW.value
    const H = opts.containerH.value
    const scene = opts.scene.value
    const hasImage = !!scene.matrix?.length || !!(scene.channelsMode && scene.channels?.length)
    if (!W || !H || !hasImage) return null
    const { canvas, ctx } = canvas2d(W, H)
    drawScene(ctx, scene, W, H, true)
    return canvas
  }

  onBeforeUnmount(() => {
    cancelAnimationFrame(renderRaf)
    dispose()
  })

  return { render, scheduleRender, exportTransparentCanvas }
}
