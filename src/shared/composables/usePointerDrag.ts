import { onScopeDispose } from 'vue'

/**
 * 从 pointerdown 起跟踪鼠标或手指，松开或组件卸载时停止；按在里面的按钮上不算拖动。
 * 监听挂在 document 上，拖出元素也不会断；onMove 的 dx / dy 相对按下时的位置。
 * 元素要设 touch-none 之类的 class，否则手指拖动会变成滚动页面。
 */
export function usePointerDrag() {
  let drag: AbortController | undefined
  onScopeDispose(() => drag?.abort())

  return (start: PointerEvent, onMove: (dx: number, dy: number, event: PointerEvent) => void) => {
    if ((start.target as Element).closest('button')) return
    drag?.abort()
    const current = (drag = new AbortController())
    const { signal } = current
    const { clientX, clientY, pointerId } = start
    const stop = (event: PointerEvent) => event.pointerId === pointerId && current.abort()

    document.addEventListener(
      'pointermove',
      (event) =>
        event.pointerId === pointerId &&
        onMove(event.clientX - clientX, event.clientY - clientY, event),
      { signal },
    )
    document.addEventListener('pointerup', stop, { signal })
    document.addEventListener('pointercancel', stop, { signal })
    // 避免选中文字。拦 mousedown 而不是 pointerdown：拦后者的话，拖动时不再有 mousemove
    document.addEventListener('mousedown', (event) => event.preventDefault(), {
      signal,
      capture: true,
    })
  }
}
