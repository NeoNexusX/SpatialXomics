/**
 * 行组：MassFlow 的 spectra/（按像素）和 ion_image/（按离子）都是
 * 「一维 intensity + offsets 行起止」，processed 的 spectra 还多一条与 intensity
 * 逐点对应的 mz。第 r 行的数据是 intensity[offsets[r] : offsets[r+1]]。
 *
 * 行在存储里首尾相接、按行号排列（第 p 行对应 axes/coordinates[p]），但行号和
 * 空间位置没有任何约定，读取只能按 offsets 定位，不能假设图上相邻的像素在
 * 存储里也相邻。
 */

import { OffsetsIndex } from './offsetsIndex'
import type { NumericData, ReadOptions, ZarrArray, ZarrReader } from './zarrReader'

export interface Row {
  start: number
  end: number
  intensity: Float32Array
  /** processed 才有：逐点 m/z；continuous 用共享 m/z 轴，这里为 null */
  mz: Float64Array | null
}

/** 强度统一成 Float32，m/z 统一成 Float64（与界面的 PixelSpectrum 一致） */
export function toFloat32(data: NumericData): Float32Array {
  return data instanceof Float32Array ? data : Float32Array.from(data as ArrayLike<number>)
}

export function toFloat64(data: NumericData): Float64Array {
  return data instanceof Float64Array ? data : Float64Array.from(data as ArrayLike<number>)
}

export class RowGroup {
  readonly offsets: OffsetsIndex

  constructor(
    readonly reader: ZarrReader,
    readonly intensity: ZarrArray,
    offsetsArray: ZarrArray,
    /** processed 的逐点 m/z；continuous 为 null */
    readonly mz: ZarrArray | null,
  ) {
    if (intensity.shape.length !== 1) {
      throw new Error(`[RowGroup] ${intensity.path}: intensity must be 1D`)
    }
    if (intensity.dtype === 'int64' || intensity.dtype === 'uint64') {
      throw new Error(
        `[RowGroup] ${intensity.path}: unsupported intensity dtype ${intensity.dtype}`,
      )
    }
    if (mz) {
      if (mz.dtype !== 'float32' && mz.dtype !== 'float64') {
        throw new Error(`[RowGroup] ${mz.path}: m/z must be float32 or float64, got ${mz.dtype}`)
      }
      if (mz.shape.length !== 1 || mz.shape[0] !== intensity.shape[0]) {
        throw new Error(`[RowGroup] ${mz.path}: mz must be 1D with the same length as intensity`)
      }
      if (mz.chunks[0] !== intensity.chunks[0]) {
        throw new Error(`[RowGroup] ${mz.path}: mz and intensity must share one chunk grid`)
      }
    }
    this.offsets = new OffsetsIndex(reader, offsetsArray, intensity.shape[0]!)
  }

  get rowCount(): number {
    return this.offsets.rowCount
  }

  /** 每个数据 chunk 的点数 */
  get chunkSize(): number {
    return this.intensity.chunks[0]!
  }

  bounds(row: number, options?: ReadOptions): Promise<[number, number]> {
    return this.offsets.bounds(row, options)
  }

  async readRow(row: number, options?: ReadOptions): Promise<Row> {
    const [start, end] = await this.bounds(row, options)
    const [intensity, mz] = await Promise.all([
      this.reader.readRange(this.intensity, start, end, options),
      this.mz ? this.reader.readRange(this.mz, start, end, options) : null,
    ])
    return {
      start,
      end,
      intensity: toFloat32(intensity),
      mz: mz ? toFloat64(mz) : null,
    }
  }
}
