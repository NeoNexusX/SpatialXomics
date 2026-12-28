/** 强度的短写法：1000 以上写成 12.3e3、4.5e6，0.01 以下用科学计数，其余保留 decimals 位小数 */
export function formatIntensity(value: number, decimals = 1): string {
  if (value === 0) return '0'
  const size = Math.abs(value)
  if (size >= 1e3) {
    const exponent = Math.floor(Math.log10(size) / 3) * 3
    return `${(value / 10 ** exponent).toFixed(1)}e${exponent}`
  }
  return size < 0.01 ? value.toExponential(1) : value.toFixed(decimals)
}
