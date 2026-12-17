import { onBeforeUnmount, type Ref } from 'vue'
import { createIonRenderer, type IonScene } from '../utils/ionScene'

interface CanvasRendererOptions {
  canvasRef: Ref<HTMLCanvasElement | null>
  containerW: Ref<number>
  containerH: Ref<number>
  scene: Readonly<Ref<IonScene>>
}

export function useCanvasRenderer(opts: CanvasRendererOptions) {
  const { drawScene, dispose } = createIonRenderer()
  let renderRaf = 0
  let ro: ResizeObserver | null = null

  function render() {
    const canvas = opts.canvasRef.value
    if (!canvas) return

    const W = opts.containerW.value
    const H = opts.containerH.value
    if (!W || !H) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = W * dpr
    canvas.height = H * dpr
    canvas.style.width = W + 'px'
    canvas.style.height = H + 'px'

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    drawScene(ctx, opts.scene.value, W, H, false)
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
    const hasSingle = !!scene.matrix?.length
    const hasChannels = !!(scene.channelsMode && scene.channels?.length)
    if (!W || !H || (!hasSingle && !hasChannels)) return null
    const canvas = document.createElement('canvas')
    canvas.width = W
    canvas.height = H
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    drawScene(ctx, scene, W, H, true)
    return canvas
  }

  function scheduleRender() {
    if (renderRaf) return
    renderRaf = requestAnimationFrame(() => {
      renderRaf = 0
      render()
    })
  }

  function observeContainer(containerRef: HTMLElement) {
    const rect = containerRef.getBoundingClientRect()
    opts.containerW.value = Math.floor(rect.width)
    opts.containerH.value = Math.floor(rect.height)
    ro = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) {
        opts.containerW.value = Math.floor(entry.contentRect.width)
        opts.containerH.value = Math.floor(entry.contentRect.height)
        scheduleRender()
      }
    })
    ro.observe(containerRef)
  }

  // Lifecycle
  onBeforeUnmount(() => {
    ro?.disconnect()
    if (renderRaf) cancelAnimationFrame(renderRaf)
    dispose()
  })

  return { render, scheduleRender, observeContainer, exportTransparentCanvas }
}
