/**
 * 行起止索引（offsets）的按需缓存：第 p 行的数据是 [offsets[p], offsets[p+1])。
 *
 * offsets 可能被切成很多小 chunk（MassFlow 写出的是 257 个值一块，56.5 万像素就有
 * 2201 块），所以不整条读：用到哪一块读哪一块，读到的值写进一条完整长度的
 * Float64Array，再在标记表里记下这一块已载入。读过的部分常驻、不淘汰，最多占
 * 8 字节/行；请求经全局队列，同一块正在请求时不重复发。
 *
 * 值按 Number 保存：行起止是数据点的下标，远小于 2^53。
 */

import { isAbortError, type ReadOptions, type ZarrArray, type ZarrReader } from './zarrReader'

export class OffsetsIndex {
  /** offsets 数组的长度（= 行数 + 1） */
  readonly length: number
  private readonly chunkSize: number
  private readonly values: Float64Array
  private readonly loaded: Uint8Array
  private readonly inFlight = new Map<number, Promise<void>>()

  constructor(
    private readonly reader: ZarrReader,
    private readonly arr: ZarrArray,
    /** 数据数组的长度，用来校验 offsets 没有越界 */
    private readonly dataLength: number,
  ) {
    if (arr.shape.length !== 1 || arr.shape[0]! < 1) {
      throw new Error(`[OffsetsIndex] ${arr.path}: expected a non-empty 1D array`)
    }
    if (
      arr.dtype !== 'int64' &&
      arr.dtype !== 'uint64' &&
      arr.dtype !== 'int32' &&
      arr.dtype !== 'uint32'
    ) {
      throw new Error(`[OffsetsIndex] ${arr.path}: expected integer offsets, got ${arr.dtype}`)
    }
    this.length = arr.shape[0]!
    this.chunkSize = arr.chunks[0]!
    this.values = new Float64Array(this.length)
    this.loaded = new Uint8Array(Math.ceil(this.length / this.chunkSize))
  }

  get rowCount(): number {
    return this.length - 1
  }

  /** 第 row 行的数据区间；需要时读 1～2 个 chunk */
  async bounds(row: number, options?: ReadOptions): Promise<[number, number]> {
    if (!(row >= 0 && row < this.rowCount)) {
      throw new RangeError(`[OffsetsIndex] row ${row} out of range (${this.rowCount} rows)`)
    }
    await this.ensureChunks(
      [Math.floor(row / this.chunkSize), Math.floor((row + 1) / this.chunkSize)],
      options,
    )
    return [this.values[row]!, this.values[row + 1]!]
  }

  /** 读出这些行（升序或乱序均可）用到的全部 chunk */
  async ensureRows(rows: ArrayLike<number>, options?: ReadOptions): Promise<void> {
    const needed = new Set<number>()
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!
      needed.add(Math.floor(row / this.chunkSize))
      needed.add(Math.floor((row + 1) / this.chunkSize))
    }
    await this.ensureChunks([...needed], options)
  }

  /** 已载入的值（调用前须 ensureRows / bounds） */
  start(row: number): number {
    return this.values[row]!
  }

  private async ensureChunks(chunks: number[], options?: ReadOptions): Promise<void> {
    options?.signal?.throwIfAborted()
    const missing = [...new Set(chunks)].filter((c) => !this.loaded[c])
    if (missing.length) await Promise.all(missing.map((c) => this.ensureChunk(c, options)))
  }

  private async ensureChunk(c: number, options?: ReadOptions): Promise<void> {
    while (!this.loaded[c]) {
      let request = this.inFlight.get(c)
      if (!request) {
        const created: Promise<void> = this.loadChunk(c, options).finally(() => {
          if (this.inFlight.get(c) === created) this.inFlight.delete(c)
        })
        this.inFlight.set(c, created)
        request = created
      }
      try {
        await request
      } catch (error) {
        // 共用的那次请求被别人取消了：我们自己没取消就再请求一次
        if (!isAbortError(error) || options?.signal?.aborted || this.reader.disposed) throw error
      }
    }
  }

  private async loadChunk(c: number, options?: ReadOptions): Promise<void> {
    const data = await this.reader.readChunk(this.arr, [c], { ...options, cache: false })
    const start = c * this.chunkSize
    const count = Math.min(this.chunkSize, this.length - start)
    let previous = start > 0 && this.loaded[c - 1] ? this.values[start - 1]! : 0
    for (let i = 0; i < count; i++) {
      const value = Number(data[i]!)
      if (!(value >= previous) || value > this.dataLength) {
        throw new Error(
          `[OffsetsIndex] ${this.arr.path}: corrupt offsets at row ${start + i} (${value} after ${previous}, data length ${this.dataLength})`,
        )
      }
      this.values[start + i] = value
      previous = value
    }
    if (start === 0 && this.values[0] !== 0) {
      throw new Error(`[OffsetsIndex] ${this.arr.path}: offsets must start at 0`)
    }
    // 并发下载时右侧块可能先完成。后完成的一侧负责校验交界处。
    const next = start + count
    if (this.loaded[c + 1] && previous > this.values[next]!) {
      throw new Error(
        `[OffsetsIndex] ${this.arr.path}: corrupt offsets at row ${next} (${this.values[next]} after ${previous})`,
      )
    }
    this.loaded[c] = 1
  }
}
