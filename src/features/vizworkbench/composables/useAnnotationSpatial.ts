/**
 * 空间评分的取图队列。
 *
 * zarr store 在主线程，离子图在这里读取，交给 worker 计算混乱度和相关。
 * ion_image 按 m/z 轴顺序把多张整图打包进一个 chunk 存，所以按轴下标从小到大读：同一
 * chunk 里的图挨着读，每个 chunk 只下载、解压一次。每个峰只读一次；worker 留着的图超出
 * 内存上限被释放、之后又要用时，在回复里列出要重读的峰，排在最前面读。
 * 开始时先读排名最前的几组（表格首屏），表格请求的组（可见行、悬停行）也提到前面。
 * 在读和等 worker 处理的图按字节封顶：worker 算得慢时读取跟着放慢。
 */

import { onUnmounted } from 'vue'
import { hotspotClip } from '@/features/vizworkbench/utils/annotation/chaos'
import { pearsonUnionMask } from '@/features/vizworkbench/utils/annotation/pearson'
import { toleranceDa } from '@/features/vizworkbench/utils/annotation/tolerance'
import type { SpatialJob, Tolerance } from '@/features/vizworkbench/types/annotation'
import { loadIonMatrixByIndex } from '@/services/zarr/ionRead'
import type { ReadOptions } from '@/services/zarr/zarrReader'
import { ionDims, mzAxisRef } from '@/services/zarr/zarrSharedState'
import { clampMzTolerance } from '@/shared/config/defaults'

/** 在读和等 worker 处理的图的总字节上限 */
const IN_FLIGHT_BYTES = 32 * 1024 * 1024
const MIN_IN_FLIGHT = 4
const MAX_IN_FLIGHT = 256
/** 一个峰最多读几次（读取出错时重试） */
const MAX_ATTEMPTS = 2
/** 开始时先读排名最前的几组 */
const FIRST_JOBS = 24

interface Read {
  axis: number
  attempt: number
}

export function useAnnotationSpatial(opts: {
  /** 当前容差（决定取图窗口） */
  tolerance: () => Tolerance
  /**
   * 把一个峰的离子图交给 worker（null = 读取失败），buffer 会被转移。worker 处理完后 resolve，
   * 带回要重读的峰
   */
  send: (
    axis: number,
    image: Float32Array | null,
    width: number,
    height: number,
  ) => Promise<number[]>
}) {
  /** 每开始或取消一批加一，旧的一批据此作废 */
  let generation = 0
  let batch = new AbortController()
  let inFlight = 0
  /** 本批要读的全部峰，按轴下标从小到大；cursor 之前的已经轮到过 */
  let sweep: number[] = []
  let cursor = 0
  /** 提前读的峰：越新的请求越靠前 */
  let bumped: number[] = []
  /** 重读与出错重试：最先读 */
  let urgent: Read[] = []
  /** 本批已经开始读的峰（重读和重试不受限） */
  let started = new Set<number>()
  let jobAxes = new Map<string, number[]>()

  /** 按当前容差读一个峰的离子图，每次都是新数组（交给 worker 时直接转移） */
  async function readImage(axis: number, options: ReadOptions): Promise<Float32Array> {
    const mz = mzAxisRef.value?.[axis]
    if (mz === undefined) throw new Error('ion image unavailable')
    const window = clampMzTolerance(toleranceDa(mz, opts.tolerance()))
    return loadIonMatrixByIndex(axis, window, options)
  }

  function inFlightLimit(): number {
    const { width, height } = ionDims.value ?? { width: 0, height: 0 }
    const fits = Math.floor(IN_FLIGHT_BYTES / (width * height * 4))
    return Math.min(MAX_IN_FLIGHT, Math.max(MIN_IN_FLIGHT, fits))
  }

  function nextRead(): Read | undefined {
    const first = urgent.shift()
    if (first) return first
    while (bumped.length > 0) {
      const axis = bumped.shift()!
      if (!started.has(axis)) return claim(axis)
    }
    while (cursor < sweep.length) {
      const axis = sweep[cursor++]!
      if (!started.has(axis)) return claim(axis)
    }
    return undefined
  }

  function claim(axis: number): Read {
    started.add(axis)
    return { axis, attempt: 1 }
  }

  async function readAndSend({ axis, attempt }: Read, gen: number): Promise<void> {
    try {
      const image = await readImage(axis, { priority: 'background', signal: batch.signal }).catch(
        () => null,
      )
      if (gen !== generation) return
      if (!image && attempt < MAX_ATTEMPTS) {
        urgent.push({ axis, attempt: attempt + 1 })
        return
      }
      const { width, height } = ionDims.value ?? { width: 0, height: 0 }
      const reread = await opts.send(axis, image, width, height)
      if (gen !== generation) return
      for (const a of reread) urgent.push({ axis: a, attempt: 1 })
    } finally {
      if (gen === generation) {
        inFlight--
        pump()
      }
    }
  }

  function pump(): void {
    const limit = inFlightLimit()
    while (inFlight < limit) {
      const next = nextRead()
      if (!next) return
      inFlight++
      void readAndSend(next, generation)
    }
  }

  /** 开始一批新任务（丢弃上一批） */
  function start(jobs: SpatialJob[]): void {
    cancel()
    jobAxes = new Map(jobs.map((j) => [j.job, j.axisIndices]))
    sweep = [...new Set(jobs.flatMap((j) => j.axisIndices))].sort((a, b) => a - b)
    const first = [...jobs].sort((a, b) => a.priority - b.priority).slice(0, FIRST_JOBS)
    bump(first.map((j) => j.job))
    pump()
  }

  function cancel(): void {
    batch.abort()
    batch = new AbortController()
    generation++
    inFlight = 0
    sweep = []
    cursor = 0
    bumped = []
    urgent = []
    started = new Set()
    jobAxes = new Map()
  }

  /** 把这些任务还没读的峰提到前面（开始时的首屏、可见行、悬停行） */
  function bump(jobKeys: string[]): void {
    const front: number[] = []
    const seen = new Set<number>()
    for (const key of jobKeys) {
      for (const axis of jobAxes.get(key) ?? []) {
        if (started.has(axis) || seen.has(axis)) continue
        seen.add(axis)
        front.push(axis)
      }
    }
    if (front.length === 0) return
    bumped = [...front, ...bumped.filter((axis) => !seen.has(axis))]
    pump()
  }

  const lifetime = new AbortController()

  /** 详情卡按需计算两峰的共定位（只展示，不计入总分） */
  async function pairOnDemand(
    axisA: number,
    axisB: number,
    minPixels: number,
  ): Promise<number | null> {
    const [a, b] = await Promise.all(
      [axisA, axisB].map((axis) => readImage(axis, { signal: lifetime.signal })),
    )
    return pearsonUnionMask(hotspotClip(a!, 99), hotspotClip(b!, 99), minPixels)
  }

  onUnmounted(() => {
    lifetime.abort()
    cancel()
  })

  return { start, cancel, bump, pairOnDemand }
}
