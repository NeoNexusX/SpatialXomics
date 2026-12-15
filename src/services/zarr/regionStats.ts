import { bins } from './workers/regionKernel'
/**
 * 区域统计：对每个区域、每个 m/z 箱，求区域内像素在这个箱里的强度和（sum）
 * 与有信号的像素数（count）。continuous 和 processed 走同一套流程：
 *
 * 1. 行：membership[p] 的第 r 位表示第 p 行（像素）属于区域 r。区域可以是离散的，
 *    行在存储里的顺序也和空间位置无关，所以每一行单独判断、单独定位
 * 2. 行起止：只读这些行用到的 offsets chunk
 * 3. 规划：每行落在哪些数据 chunk（一行可能跨两个），按 chunk 归组、去重。
 *    到这一步就知道要读多少 chunk，交给 confirm 决定是否继续
 * 4. 扫描：按 chunk 编号顺序逐个处理，同时最多预取 window 个，读完即丢，不进缓存
 * 5. 累加：跳过 0 和非有限值；sum 累加箱内所有点；同一行在同一箱只计一次 count。
 *    按顺序处理保证跨 chunk 的行，其各段连续到达，所以「只计一次」是精确的
 *
 * 两种模式只有两处不同：continuous 的每行是稠密的，第 k 个值就是共享 m/z 轴的
 * 第 k 个位置（分箱 = 轴位置，不读 mz 数组）；processed 读同号的 mz chunk，
 * 分箱 = round(m/z ÷ 箱宽)，并跳过 m/z ≤ 0 的点。
 */

import type { RowGroup } from './rowGroup'

export type RegionBinning = { kind: 'axis'; axis: Float64Array } | { kind: 'width'; width: number }

export interface ScanEstimate {
  /** 要读的数据 chunk 数（processed 的 intensity 与 mz 同号，算一个） */
  chunks: number
  /** 要发的请求数 */
  requests: number
  /** 预计下载的字节数（按已下载 chunk 的平均压缩大小估算） */
  bytes: number
}

export interface RegionStatsOptions {
  binning: RegionBinning
  window?: number
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
  /** 扫描前调用；返回 false 则放弃（抛 RegionScanDeclinedError） */
  confirm?: (estimate: ScanEstimate) => boolean | Promise<boolean>
}

export interface RegionStats {
  /** 每个箱的 m/z（continuous 为共享轴本身） */
  mz: Float64Array
  /** 每个区域一份，与 mz 一一对应 */
  sum: Float64Array[]
  /** 每个区域一份：这个箱里有信号的行（像素）数 */
  count: Int32Array[]
}

/** 数据不支持区域统计（缺少像素主序的谱，或 continuous 的行不是稠密的） */
export class RegionStatsUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RegionStatsUnavailableError'
  }
}

/** 用户看了预计下载量后选择不继续 */
export class RegionScanDeclinedError extends Error {
  constructor() {
    super('[regionStats] scan declined')
    this.name = 'RegionScanDeclinedError'
  }
}

const INITIAL_BIN_CAPACITY = 1 << 16

export async function computeRegionStats(
  group: RowGroup,
  membership: Uint8Array,
  regionCount: number,
  options: RegionStatsOptions,
): Promise<RegionStats> {
  if (regionCount < 1 || regionCount > 8) {
    throw new Error(`[regionStats] 1-8 regions are supported, got ${regionCount}`)
  }
  if (membership.length !== group.rowCount) {
    throw new Error(
      `[regionStats] membership covers ${membership.length} rows, data has ${group.rowCount}`,
    )
  }
  const { binning, signal } = options
  signal?.throwIfAborted()
  const axisMode = binning.kind === 'axis'
  const rowLength = axisMode ? binning.axis.length : 0
  if (!axisMode && (!Number.isFinite(binning.width) || binning.width <= 0))
    throw new Error('[regionStats] bin width must be > 0')

  // 1) 属于任一区域的行（升序）
  const rows: number[] = []
  for (let p = 0; p < membership.length; p++) if (membership[p]) rows.push(p)

  let accumulators = Array.from({ length: regionCount }, () =>
    bins(axisMode ? rowLength : INITIAL_BIN_CAPACITY),
  )

  if (rows.length) {
    // 2) 行起止
    const { offsets } = group
    await offsets.ensureRows(rows, { signal, priority: 'background' })

    // 3) 规划：行升序 + offsets 单调 ⇒ 生成的 chunk 号单调不减，每个 chunk 的片段连续
    const cs = group.chunkSize
    const chunkIds: number[] = []
    const chunkFirstSlice: number[] = []
    const sliceRow: number[] = []
    const sliceFrom: number[] = []
    const sliceTo: number[] = []
    const sliceK0: number[] = []
    for (const p of rows) {
      const start = offsets.start(p)
      const end = offsets.start(p + 1)
      if (end <= start) continue
      if (axisMode && end - start !== rowLength) {
        throw new RegionStatsUnavailableError(
          `[regionStats] spectra row ${p} has ${end - start} values, expected ${rowLength} (m/z axis length)`,
        )
      }
      const first = Math.floor(start / cs)
      const last = Math.floor((end - 1) / cs)
      for (let c = first; c <= last; c++) {
        const chunkStart = c * cs
        const from = Math.max(start, chunkStart)
        const to = Math.min(end, chunkStart + cs)
        if (chunkIds[chunkIds.length - 1] !== c) {
          chunkIds.push(c)
          chunkFirstSlice.push(sliceRow.length)
        }
        sliceRow.push(p)
        sliceFrom.push(from - chunkStart)
        sliceTo.push(to - chunkStart)
        sliceK0.push(from - start)
      }
    }
    chunkFirstSlice.push(sliceRow.length)

    const arrays = group.mz ? [group.intensity, group.mz] : [group.intensity]
    if (chunkIds.length) {
      // 预计下载量：按已下载 chunk 的平均压缩大小；还没下载过的数组先读规划里的第一块
      if (options.confirm) {
        let bytes = 0
        for (const arr of arrays) {
          let average = group.reader.averageChunkBytes(arr)
          if (average == null) {
            const sample = await group.reader.readChunk(arr, [chunkIds[0]!], {
              signal,
              priority: 'background',
            })
            // 稀疏数组首块可能为 404。此时按解码大小估算，避免把整份下载当成 0 字节。
            average = group.reader.averageChunkBytes(arr) ?? sample.byteLength
          }
          bytes += average * chunkIds.length
        }
        signal?.throwIfAborted()
        const proceed = await options.confirm({
          chunks: chunkIds.length,
          requests: chunkIds.length * arrays.length,
          bytes,
        })
        signal?.throwIfAborted()
        if (!proceed) throw new RegionScanDeclinedError()
      }

      // 4) + 5) 按 chunk 顺序扫描、累加
      let position = 0
      const width = axisMode ? 0 : binning.width
      await group.reader.scanChunks(
        arrays,
        chunkIds,
        async (_chunkIndex, data) => {
          const begin = chunkFirstSlice[position]!
          const end = chunkFirstSlice[++position]!
          const rows = sliceRow.slice(begin, end)
          // Never detach a scan buffer: it may be cached or shared. When only
          // a small span is used, transfer a private copy of that span instead.
          const transfer: Transferable[] = accumulators.flatMap((a) => [
            a.sum.buffer,
            a.count.buffer,
            a.last.buffer,
          ])
          const from = sliceFrom[begin]!
          const to = sliceTo[end - 1]!
          const compact = to - from < data[0]!.length / 2
          const parts = compact
            ? data.map((chunk) => {
                const part = chunk.slice(from, to)
                transfer.push(part.buffer)
                return part
              })
            : data
          const starts = sliceFrom.slice(begin, end)
          const ends = sliceTo.slice(begin, end)
          if (compact) {
            for (let i = 0; i < starts.length; i++) {
              starts[i]! -= from
              ends[i]! -= from
            }
          }
          accumulators = await group.reader.workers.run(
            {
              kind: 'region',
              accumulators,
              width,
              data: parts,
              sliceRow: rows,
              sliceFrom: starts,
              sliceTo: ends,
              sliceK0: sliceK0.slice(begin, end),
              masks: rows.map((row) => membership[row]!),
            },
            signal,
            transfer,
          )
        },
        { window: options.window, signal, priority: 'background', onProgress: options.onProgress },
      )
    }
  }

  if (axisMode) {
    return {
      mz: binning.axis,
      sum: accumulators.map((acc) => acc.sum),
      count: accumulators.map((acc) => acc.count),
    }
  }

  // processed：只保留至少一个区域有信号的箱，按 m/z 升序
  const capacity = Math.max(...accumulators.map((acc) => acc.sum.length))
  const keys: number[] = []
  for (let key = 0; key < capacity; key++) {
    if (accumulators.some((acc) => key < acc.count.length && acc.count[key]! > 0)) keys.push(key)
  }
  return {
    mz: Float64Array.from(keys, (key) => key * binning.width),
    sum: accumulators.map((acc) => Float64Array.from(keys, (key) => acc.sum[key] ?? 0)),
    count: accumulators.map((acc) => Int32Array.from(keys, (key) => acc.count[key] ?? 0)),
  }
}
