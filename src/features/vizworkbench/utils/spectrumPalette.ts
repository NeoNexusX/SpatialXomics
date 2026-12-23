/** AverageSpectrum 图表的配色。ECharts 不读 CSS 变量，深浅两套颜色由代码传入 */
const light = {
  axis: {
    /** 坐标轴名称（m/z、Intensity） */
    nameText: '#6b7280',
    /** 轴线与刻度 */
    line: '#9ca3af',
    /** 刻度数字 */
    label: '#4b5563',
    splitLine: '#e5e7eb',
  },
  /** profile 谱线 */
  series: { line: '#374151', area: 'rgba(55, 65, 81, 0.06)' },
  /** centroid 柱条 */
  bar: '#6b7280',
  /** 选中 m/z 的竖线及其标签，深浅底色上都看得清 */
  selector: '#ef4444',
  dataZoom: { border: '#d1d5db', filler: 'rgba(59, 130, 246, 0.12)', handle: '#4d99f7' },
}

const dark: typeof light = {
  axis: { nameText: '#f6f5f4', line: '#f6f5f4', label: '#d1d5db', splitLine: '#374151' },
  series: { line: '#eef1f6', area: 'rgba(13, 87, 234, 0.08)' },
  bar: '#9ca3af',
  selector: '#ef4444',
  dataZoom: { border: '#f6f5f4', filler: 'rgba(8, 95, 235, 0.18)', handle: '#4d99f7' },
}

export const spectrumPalette = (isDark: boolean) => (isDark ? dark : light)
