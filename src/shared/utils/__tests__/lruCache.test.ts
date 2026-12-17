import { describe, expect, it } from 'vitest'
import { LruCache } from '../lruCache'

describe('LruCache', () => {
  it('evicts the least recently used entry beyond the entry limit', () => {
    const cache = new LruCache<string, number>(2)
    cache.set('a', 1)
    cache.set('b', 2)
    cache.get('a')
    cache.set('c', 3)
    expect(cache.get('b')).toBeUndefined()
    expect(cache.get('a')).toBe(1)
    expect(cache.get('c')).toBe(3)
  })

  it('evicts by total size under a byte budget', () => {
    const cache = new LruCache<string, Uint8Array>({ maxBytes: 10, sizeOf: (v) => v.byteLength })
    cache.set('a', new Uint8Array(4))
    cache.set('b', new Uint8Array(4))
    cache.get('a')
    cache.set('c', new Uint8Array(4))
    expect(cache.get('b')).toBeUndefined()
    expect(cache.get('a')).toBeDefined()
    expect(cache.totalBytes).toBe(8)
  })

  it('does not keep an entry larger than the whole budget', () => {
    const cache = new LruCache<string, Uint8Array>({ maxBytes: 10, sizeOf: (v) => v.byteLength })
    cache.set('small', new Uint8Array(2))
    cache.set('huge', new Uint8Array(11))
    expect(cache.get('huge')).toBeUndefined()
    expect(cache.get('small')).toBeDefined()
    expect(cache.totalBytes).toBe(2)
  })

  it('keeps the byte total right when entries are replaced, deleted or cleared', () => {
    const cache = new LruCache<string, Uint8Array>({ maxBytes: 100, sizeOf: (v) => v.byteLength })
    cache.set('a', new Uint8Array(4))
    cache.set('a', new Uint8Array(6))
    expect(cache.totalBytes).toBe(6)
    cache.set('b', new Uint8Array(3))
    cache.delete('a')
    expect(cache.totalBytes).toBe(3)
    cache.clear()
    expect(cache.totalBytes).toBe(0)
    expect(cache.size).toBe(0)
  })
})
