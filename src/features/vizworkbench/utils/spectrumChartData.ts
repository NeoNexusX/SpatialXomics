/** One [m/z, intensity] pair; a chart's points ascend by m/z. */
export type ChartPoint = [mz: number, intensity: number]

/** 谱图上的 m/z 统一显示 8 位小数 */
export function formatSpectrumMz(mz: number): string {
  return mz.toFixed(8)
}

/** 提示框里的强度也是 8 位小数。归一化后的强度会小到 1e-6 以下，改用科学计数，免得显示成 0 */
export function formatSpectrumIntensity(intensity: number): string {
  const tiny = intensity !== 0 && Math.abs(intensity) < 1e-6
  return tiny ? intensity.toExponential(8) : intensity.toFixed(8)
}

/**
 * Build ECharts [m/z, intensity] pairs from index-aligned m/z / intensity
 * arrays. Non-finite intensities are always dropped.
 *
 * 零值只在 keepZeros 时保留：profile 模式下相邻点由折线连接，过滤掉零值会让
 * ECharts 在两个"幸存点"之间画直线穿过整段空白区，凭空连出并不存在的信号，
 * 所以 profile 模式必须保留零值；centroid 模式每个峰是独立的 bar，过滤零值
 * 只是省去数万个空 bar，不影响视觉。
 */
export function buildSpectrumChartData(
  mz: ArrayLike<number>,
  intensity: ArrayLike<number>,
  keepZeros: boolean,
): ChartPoint[] {
  const length = Math.min(mz.length, intensity.length)
  const data: ChartPoint[] = []
  for (let i = 0; i < length; i++) {
    const v = intensity[i]!
    if (!Number.isFinite(v)) continue
    if (keepZeros || v !== 0) data.push([mz[i]!, v])
  }
  return data
}

/**
 * 为 dataZoom 缩略图构建"保峰 + 位置对齐"的抽稀数据：把 m/z 范围等分成 `width` 个桶，
 * 每桶取最高的点，空桶补一个强度为 0 的占位点。
 *
 * ECharts 画缩略图时每隔固定步长取一个原始点，窄峰容易整个漏掉；又按数组下标均匀
 * 摆放这些点，不看真实 m/z，峰间距不均匀时会和主图错位。等宽分桶之后下标与 m/z
 * 成正比，两个问题一起消失（误差不超过一个桶宽）。点数比桶少时同样要分桶。
 */
export function thinToWidth(data: ChartPoint[], width: number): ChartPoint[] {
  const buckets = Math.max(1, Math.floor(width))
  const first = data[0]![0]
  const last = data[data.length - 1]![0]
  const span = last - first
  if (!(span > 0)) return data

  const result: ChartPoint[] = []
  let i = 0
  for (let bucket = 0; bucket < buckets; bucket++) {
    const isLast = bucket === buckets - 1
    const end = first + ((bucket + 1) / buckets) * span
    let highest: ChartPoint = [first + (bucket / buckets) * span, 0]
    for (let empty = true; i < data.length && (isLast || data[i]![0] < end); i++) {
      if (empty || data[i]![1] > highest[1]) highest = data[i]!
      empty = false
    }
    result.push(highest)
  }
  return result
}

export type ZoomWindow = [start: number, end: number]

/** 把沿用的缩放窗口钳位到新数据的 m/z 范围；与新数据没有交集时回到全谱 */
export function clampZoomWindow(zoom: ZoomWindow | null, data: ChartPoint[]): ZoomWindow | null {
  if (!zoom || !data.length) return null
  const start = Math.max(zoom[0], data[0]![0])
  const end = Math.min(zoom[1], data[data.length - 1]![0])
  return end > start ? [start, end] : null
}

/** 宽度不变、把 mz 放到中间的窗口；贴近谱的一端时整体平移，不越过首尾数据点 */
export function centerZoomWindow(zoom: ZoomWindow, mz: number, data: ChartPoint[]): ZoomWindow {
  const width = zoom[1] - zoom[0]
  const first = data[0]![0]
  const last = data[data.length - 1]![0]
  const start = Math.max(first, Math.min(last - width, mz - width / 2))
  return [start, start + width]
}
