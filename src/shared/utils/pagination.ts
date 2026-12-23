/** 分页按钮：7 页以内全部列出；更多时只留首尾页和当前页附近的三页，如 [1, '...', 4, 5, 6, '...', 20] */
export function buildPageList(current: number, total: number): (number | string)[] {
  const last = Math.max(1, total)
  if (last <= 7) return Array.from({ length: last }, (_, i) => i + 1)
  const middle = Math.min(Math.max(current, 3), last - 2)
  return [
    1,
    ...(middle > 3 ? ['...'] : []),
    middle - 1,
    middle,
    middle + 1,
    ...(middle < last - 2 ? ['...'] : []),
    last,
  ]
}
