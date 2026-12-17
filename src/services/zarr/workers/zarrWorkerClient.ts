import PQueue from 'p-queue'
import { zarrLimits } from '@/shared/config/zarr'
import { execute, type Job, type Results } from './jobs'

/** One job per worker. Aborting an active job discards its slot.
 * The page owns the pool and terminates all slots during teardown. */
export class ZarrWorkers {
  private readonly queue: PQueue
  private readonly lifetime = new AbortController()
  private readonly workers = new Set<Worker>()
  private readonly indices = new WeakMap<Worker, Int32Array>()
  private readonly idle: Worker[] = []
  constructor(count: number) {
    this.queue = new PQueue({ concurrency: Math.min(zarrLimits.workerCount, Math.max(1, count)) })
  }

  async run<T extends Job>(
    job: T,
    signal?: AbortSignal,
    transfer: Transferable[] = [],
    large = true,
  ): Promise<Results[T['kind']]> {
    const active = signal ? AbortSignal.any([this.lifetime.signal, signal]) : this.lifetime.signal
    active.throwIfAborted()
    type Output = Results[T['kind']]
    if (!large || typeof Worker === 'undefined') return (await execute(job)) as Output
    return this.queue.add(
      async () => {
        active.throwIfAborted()
        let worker = this.idle.pop()
        if (!worker) {
          worker = new Worker(new URL('./zarr.worker.ts', import.meta.url), { type: 'module' })
          this.workers.add(worker)
        }
        const slot = worker
        // Cancellation of a synchronous WASM call requires terminating that slot.
        return new Promise<Output>((resolve, reject) => {
          const finish = (discard = false) => {
            active.removeEventListener('abort', abort)
            slot.onmessage = slot.onerror = slot.onmessageerror = null
            if (discard) {
              this.indices.delete(slot)
              this.workers.delete(slot)
              slot.terminate()
            } else this.idle.push(slot)
          }
          const abort = () => {
            finish(true)
            reject(active.reason)
          }
          active.addEventListener('abort', abort, { once: true })
          slot.onmessage = ({ data }) => {
            finish()
            if (data.error) reject(new Error(data.error))
            else resolve(data.result)
          }
          slot.onerror = slot.onmessageerror = () => {
            finish(true)
            reject(new Error('Zarr worker failed'))
          }
          try {
            if (job.kind === 'map' && this.indices.get(slot) === job.cells) {
              slot.postMessage({ kind: job.kind, values: job.values, size: job.size }, transfer)
            } else {
              slot.postMessage(job, transfer)
              if (job.kind === 'map') this.indices.set(slot, job.cells)
            }
          } catch (e) {
            finish(true)
            reject(e)
          }
        })
      },
      { signal: active, priority: job.kind === 'region' ? 0 : 1 },
    )
  }

  dispose() {
    this.lifetime.abort()
    for (const worker of this.workers) {
      this.indices.delete(worker)
      worker.terminate()
    }
    this.workers.clear()
    this.idle.length = 0
  }
}
