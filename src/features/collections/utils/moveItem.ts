/** 把 from 处的项移到 to；位置没变或越界时原样返回 */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  const inRange = (index: number) => index >= 0 && index < list.length
  if (from === to || !inRange(from) || !inRange(to)) return list
  const next = [...list]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}
