import { shallowRef, type Ref } from 'vue'
import { usePointerDrag } from '@/shared/composables/usePointerDrag'
import { initialCamera, zoomCamera, type ViewCamera } from '../utils/fitTransform'

const BUTTON_STEP = 1.5

/** Camera of the ion image; points and sizes are CSS pixels of the viewport. */
export function useZoomPan(width: Readonly<Ref<number>>, height: Readonly<Ref<number>>) {
  const camera = shallowRef<ViewCamera>(initialCamera)
  const startDrag = usePointerDrag()

  /** Multiply the zoom while the point (x, y) stays where it is. */
  function zoomBy(factor: number, x = width.value / 2, y = height.value / 2) {
    camera.value = zoomCamera(camera.value, x, y, camera.value.zoom * factor)
  }

  function startPan(event: PointerEvent) {
    const { zoom, panX, panY } = camera.value
    if (zoom <= 1 || event.button !== 0) return
    startDrag(event, (dx, dy) => (camera.value = { zoom, panX: panX + dx, panY: panY + dy }))
  }

  return {
    camera,
    zoomBy,
    zoomIn: () => zoomBy(BUTTON_STEP),
    zoomOut: () => zoomBy(1 / BUTTON_STEP),
    resetZoom: () => (camera.value = initialCamera),
    startPan,
  }
}
