import { computed, shallowRef } from 'vue'
import { moveItem } from '../utils/moveItem'

/**
 * 有序多选：按选择顺序保存。状态独立于数据集列表，所以翻页和搜索后选择还在。
 * @param max 最多选多少项，每次勾选时求值（剩余名额会随集合已有的成员变化）
 */
export function useOrderedSelection<T extends { publicId: string }>(
  max: () => number = () => Infinity,
) {
  const selected = shallowRef<T[]>([])
  const selectedIds = computed(() => new Set(selected.value.map((d) => d.publicId)))

  const isSelected = (publicId: string) => selectedIds.value.has(publicId)

  function removeById(publicId: string) {
    selected.value = selected.value.filter((d) => d.publicId !== publicId)
  }

  /** 选中则取消，未选中则追加到末尾。达到上限不再追加，返回 false */
  function toggle(item: T): boolean {
    if (isSelected(item.publicId)) removeById(item.publicId)
    else if (selected.value.length < max()) selected.value = [...selected.value, item]
    else return false
    return true
  }

  function move(from: number, to: number) {
    selected.value = moveItem(selected.value, from, to)
  }

  function clear() {
    selected.value = []
  }

  return { selected, isSelected, toggle, move, removeById, clear }
}
