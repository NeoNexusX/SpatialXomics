import { mount } from '@vue/test-utils'
import { ref, shallowReactive } from 'vue'
import type { IonScene } from '../../utils/ionScene'
import { useCanvasRenderer } from '../useCanvasRenderer'

/**
 * jsdom 没有 2D canvas：把 getContext('2d') 换成一个记录对象，测试通过它看写了哪些像素、
 * 什么顺序。每个 canvas 一个上下文，puts 按写入顺序记录全部 putImageData（存副本，
 * 渲染器会复用同一块缓冲）。
 */
export function installCanvasStub(): { puts: ImageData[] } {
  const puts: ImageData[] = []
  const contexts = new WeakMap<HTMLCanvasElement, unknown>()
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string) {
    if (type !== '2d') return null
    let ctx = contexts.get(this)
    if (!ctx) {
      ctx = {
        canvas: this,
        imageSmoothingEnabled: true,
        fillStyle: '',
        setTransform() {},
        clearRect() {},
        fillRect() {},
        drawImage() {},
        createImageData(w: number, h: number) {
          return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }
        },
        putImageData(img: ImageData) {
          puts.push({ ...img, data: img.data.slice() })
        },
      }
      contexts.set(this, ctx)
    }
    return ctx
  } as unknown as HTMLCanvasElement['getContext']
  return { puts }
}

/** 第 i 个像素的 RGBA */
export function px(img: ImageData, i: number) {
  return [img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2], img.data[i * 4 + 3]]
}

/** 在组件里启动渲染器（要用生命周期钩子），画布 200×100、网格默认 2×2。改 scene 后自己调 render */
export function mountRenderer(initial: Partial<IonScene> = {}) {
  const scene = shallowReactive<IonScene>({
    matrix: null,
    matrixCols: 2,
    matrixRows: 2,
    colormap: 'inferno',
    intensityScale: 'linear',
    gamma: 1,
    ...initial,
  })
  let renderer!: ReturnType<typeof useCanvasRenderer>
  mount({
    setup() {
      renderer = useCanvasRenderer({
        canvasRef: ref(document.createElement('canvas')),
        containerW: ref(200),
        containerH: ref(100),
        scene: ref(scene),
      })
      return () => null
    },
  })
  return { scene, ...renderer }
}
