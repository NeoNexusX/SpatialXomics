/**
 * Simple, generic LRU cache with O(1) get / set.
 *
 * Capacity is either an entry count (`new LruCache(20)`) or a byte budget
 * (`new LruCache({ maxBytes, sizeOf })`). With a byte budget the least
 * recently used entries are evicted until the total size fits; an entry larger
 * than the whole budget is not kept at all.
 *
 * Implementation note: we rely on `Map`'s built-in insertion-order
 * iteration. On a hit, `get` deletes the entry first and re-inserts it,
 * which moves it to the tail (most-recently-used position).
 */
export interface LruByteBudget<V> {
  maxBytes: number
  sizeOf: (value: V) => number
}

export class LruCache<K, V> {
  private map = new Map<K, V>()
  private readonly maxEntries: number
  private readonly maxBytes: number
  private readonly sizeOf: ((value: V) => number) | null
  private bytes = 0

  constructor(capacity: number | LruByteBudget<V> = 5) {
    if (typeof capacity === 'number') {
      this.maxEntries = Math.max(1, capacity)
      this.maxBytes = Infinity
      this.sizeOf = null
    } else {
      this.maxEntries = Infinity
      this.maxBytes = Math.max(0, capacity.maxBytes)
      this.sizeOf = capacity.sizeOf
    }
  }

  /** Total size of the cached values (byte-budget mode), otherwise 0. */
  get totalBytes(): number {
    return this.bytes
  }

  get size(): number {
    return this.map.size
  }

  get(key: K): V | undefined {
    const v = this.map.get(key)
    if (v === undefined) return undefined
    // hit → move to end
    this.map.delete(key)
    this.map.set(key, v)
    return v
  }

  set(key: K, value: V): void {
    this.delete(key)
    const size = this.sizeOf ? this.sizeOf(value) : 0
    if (size > this.maxBytes) return
    this.map.set(key, value)
    this.bytes += size
    while (this.map.size > this.maxEntries || this.bytes > this.maxBytes) {
      // Evict the least-recently-used entry: the FIRST key in Map iteration order.
      const oldest = this.map.keys().next().value as K | undefined
      if (oldest === undefined) break
      this.delete(oldest)
    }
  }

  delete(key: K): void {
    if (!this.map.has(key)) return
    if (this.sizeOf) this.bytes -= this.sizeOf(this.map.get(key) as V)
    this.map.delete(key)
  }

  clear(): void {
    this.map.clear()
    this.bytes = 0
  }
}
