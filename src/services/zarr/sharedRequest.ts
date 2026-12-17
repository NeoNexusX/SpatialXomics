export const priorityRank = { critical: 2, interactive: 1, background: 0 }
export type ZarrPriority = keyof typeof priorityRank

export interface ReadOptions {
  signal?: AbortSignal
  priority?: ZarrPriority
  onProgress?: (path: string, done: number, total: number) => void
  onRetry?: (path: string, attempt: number) => void
}

// zarrita passes only the signal to the storage adapter for metadata reads.
export const demands = new WeakMap<AbortSignal, Demand>()
export class Demand {
  readonly controller = new AbortController()
  readonly signal = this.controller.signal
  readonly consumers = new Set<ReadOptions>()
  readonly promotions = new Set<() => void>()
  constructor(public priority: ZarrPriority) {
    demands.set(this.signal, this)
  }
  promote(priority: ZarrPriority) {
    if (priorityRank[priority] <= priorityRank[this.priority]) return
    this.priority = priority
    for (const promote of this.promotions) promote()
  }
  onRetry = (path: string, attempt: number) => {
    for (const consumer of this.consumers) consumer.onRetry?.(path, attempt)
  }
  onProgress = (path: string, done: number, total: number) => {
    for (const consumer of this.consumers) consumer.onProgress?.(path, done, total)
  }
}

/** Stop remaining branches of a failed composite read. Each branch is a
 * subscriber, so this does not abort work still needed by another operation. */
export async function withReadScope<T>(
  options: ReadOptions,
  read: (scoped: ReadOptions) => Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  const signal = options.signal
    ? AbortSignal.any([options.signal, controller.signal])
    : controller.signal
  signal.throwIfAborted()
  const parent = options.signal && demands.get(options.signal)
  if (parent) demands.set(signal, parent)
  try {
    return await read({ ...options, signal })
  } catch (error) {
    controller.abort()
    throw error
  }
}

// The network request belongs to the union of live consumers. A cancelled
// subscriber stops waiting immediately, even if another still needs the bytes.
export class SharedRequests<K, V> {
  private entries = new Map<K, { demand: Demand; promise: Promise<V> }>()
  async run(key: K, options: ReadOptions, load: (d: Demand) => Promise<V>): Promise<V> {
    const { signal, priority = 'interactive' } = options
    signal?.throwIfAborted()
    const subscriber = { onRetry: options.onRetry, onProgress: options.onProgress }
    const parent = signal && demands.get(signal)
    let entry = this.entries.get(key)
    if (!entry) {
      const demand = new Demand(priority)
      const promise = load(demand)
        .catch((error) => {
          // Stop sibling work still pending after a failed composite read.
          demand.controller.abort()
          throw error
        })
        .finally(() => {
          if (this.entries.get(key)?.demand === demand) this.entries.delete(key)
        })
      entry = { demand, promise }
      this.entries.set(key, entry)
    }
    const { demand, promise } = entry
    demand.consumers.add(subscriber)
    demand.promote(priority)
    const promote = () => demand.promote(parent!.priority)
    parent?.promotions.add(promote)
    return new Promise<V>((resolve, reject) => {
      const cleanup = () => {
        signal?.removeEventListener('abort', abort)
        parent?.promotions.delete(promote)
        demand.consumers.delete(subscriber)
      }
      const abort = () => {
        cleanup()
        reject(signal!.reason)
        if (!demand.consumers.size && this.entries.get(key) === entry) {
          this.entries.delete(key)
          demand.controller.abort()
        }
      }
      signal?.addEventListener('abort', abort, { once: true })
      promise.then(
        (value) => {
          cleanup()
          resolve(value)
        },
        (error) => {
          cleanup()
          reject(error)
        },
      )
      if (signal?.aborted) abort()
    })
  }
  clear() {
    for (const { demand } of this.entries.values()) demand.controller.abort()
    this.entries.clear()
  }
}
