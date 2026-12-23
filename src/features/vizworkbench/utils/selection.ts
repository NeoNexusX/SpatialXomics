/** 选中的 id：null = 全部（默认），空集合 = 一个也不选 */
export type Selection<T> = ReadonlySet<T> | null

export function isSelected<T>(selection: Selection<T>, id: T): boolean {
  return !selection || selection.has(id)
}

/** 切换一项；还是「全部」时先按 all 展开 */
export function toggleSelected<T>(selection: Selection<T>, id: T, all: Iterable<T>): Set<T> {
  const next = new Set(selection ?? all)
  if (!next.delete(id)) next.add(id)
  return next
}
