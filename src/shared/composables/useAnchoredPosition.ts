import { useEventListener, useResizeObserver } from '@vueuse/core'
import { shallowRef, watch, type CSSProperties, type Ref } from 'vue'

/**
 * 让 Teleport 到 body 的浮层（下拉菜单等）贴着锚点元素：离开原 DOM 位置后不会被父级
 * 裁掉或盖住，代价是位置要自己算。下方放不下且上方更宽裕时向上翻转。
 * 缺省与锚点同宽；给了 width 就是定宽，左缘钳制在视口内。
 */
export function useAnchoredPosition(
  anchor: Ref<HTMLElement | null>,
  open: Ref<boolean>,
  options: { gap?: number; maxHeight?: () => number; width?: number } = {},
) {
  const { gap = 4, maxHeight: heightLimit = () => 256, width: fixedWidth } = options
  const style = shallowRef<CSSProperties>({})

  function update() {
    if (!anchor.value) return
    const rect = anchor.value.getBoundingClientRect()
    const viewportW = window.innerWidth
    const width = fixedWidth ? Math.min(fixedWidth, viewportW - 32) : rect.width
    const left = fixedWidth ? Math.min(Math.max(16, rect.left), viewportW - width - 16) : rect.left
    const maxHeight = heightLimit()
    const below = window.innerHeight - rect.bottom - gap
    const above = rect.top - gap
    const flip = below < maxHeight && above > below
    style.value = {
      position: 'fixed',
      left: `${left}px`,
      width: `${width}px`,
      maxHeight: `${Math.max(0, Math.min(maxHeight, flip ? above : below))}px`,
      ...(flip
        ? { bottom: `${window.innerHeight - rect.top + gap}px` }
        : { top: `${rect.bottom + gap}px` }),
    }
  }

  watch(open, (isOpen) => isOpen && update())
  // 捕获阶段才能收到任意祖先的滚动
  useEventListener(() => (open.value ? window : null), ['scroll', 'resize'], update, {
    capture: true,
    passive: true,
  })
  // 锚点自己也会变高，如标签输入框换行
  useResizeObserver(() => (open.value ? anchor.value : null), update)

  return style
}
