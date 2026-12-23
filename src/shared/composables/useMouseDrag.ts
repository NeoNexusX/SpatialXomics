import { onScopeDispose } from 'vue'

/**
 * 从 mousedown 起跟踪鼠标，松开按键或组件卸载时停止。监听挂在 document 上，拖出元素也不会断；
 * onMove 的 dx / dy 相对按下时的位置。
 */
export function useMouseDrag() {
  let drag: AbortController | undefined
  onScopeDispose(() => drag?.abort())

  return (start: MouseEvent, onMove: (dx: number, dy: number, event: MouseEvent) => void) => {
    start.preventDefault()
    drag?.abort()
    const current = (drag = new AbortController())
    const { signal } = current
    const { clientX, clientY } = start
    document.addEventListener(
      'mousemove',
      (event) => onMove(event.clientX - clientX, event.clientY - clientY, event),
      { signal },
    )
    document.addEventListener('mouseup', () => current.abort(), { signal })
  }
}
