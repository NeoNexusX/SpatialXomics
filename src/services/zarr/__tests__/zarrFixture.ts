/**
 * 测试用的内存 zarr：用 zarrita 自己写（规范格式，末尾 chunk 补齐），
 * 再把全局 fetch 换成按 URL 查这份数据，不存在的对象返回 404。
 */
import * as zarr from 'zarrita'
import { vi } from 'vitest'

type NumericArray = Float32Array | Float64Array | Uint32Array | Int32Array | BigInt64Array

let fixtures = 0

export class ZarrFixture {
  /** 每个夹具一个独立 URL：读取器按 URL 共享，避免测试之间串缓存 */
  readonly url = `https://cdn.test/run-${++fixtures}.zarr/`
  /** zarrita 的内存存储：key 带前导 / */
  readonly objects = new Map<string, Uint8Array>()
  /** 每次请求的相对路径（按请求顺序） */
  readonly requested: string[] = []
  /** 这些路径返回给定的 HTTP 状态 */
  readonly statuses = new Map<string, number>()
  private readonly root = zarr.root(this.objects)

  async group(path: string, attributes: Record<string, unknown>): Promise<void> {
    await zarr.create(path ? this.root.resolve(path) : this.root, { attributes })
  }

  async array(
    path: string,
    dtype: 'float32' | 'float64' | 'uint32' | 'int32' | 'int64',
    shape: number[],
    chunkShape: number[],
    data: NumericArray,
  ): Promise<void> {
    const arr = await zarr.create(this.root.resolve(path), { shape, chunkShape, dtype })
    const stride = shape.map((_, i) => shape.slice(i + 1).reduce((a, b) => a * b, 1))
    await zarr.set(arr, null, { data, shape, stride } as never)
  }

  remove(path: string): void {
    this.objects.delete(`/${path}`)
  }

  /** 相对路径以 prefix 开头的请求 */
  requests(prefix: string): string[] {
    return this.requested.filter((path) => path.startsWith(prefix))
  }

  install(): void {
    const originalFetch = globalThis.fetch
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('data:application/wasm')) return originalFetch(url)
        if (!url.startsWith(this.url)) return new Response('foreign', { status: 404 })
        const path = url.slice(this.url.length)
        this.requested.push(path)
        const status = this.statuses.get(path)
        if (status) return new Response('error', { status })
        const bytes = this.objects.get(`/${path}`)
        return bytes ? new Response(bytes.slice()) : new Response('not found', { status: 404 })
      }),
    )
  }
}

export const int64 = (values: number[]) => BigInt64Array.from(values.map((v) => BigInt(v)))

/** 1-based (x, y) 列表 → (n, 3) uint32 坐标（z = 1） */
export const coords3 = (xy: [number, number][]) =>
  Uint32Array.from(xy.flatMap(([x, y]) => [x, y, 1]))

export function rootAttrs(spatialShape: [number, number]): Record<string, unknown> {
  return {
    format: 'massflow.msi_zarr',
    format_version: '1.1',
    write_state: 'complete',
    coordinate_order: ['x', 'y', 'z'],
    coordinate_base: 1,
    spatial_shape: spatialShape,
  }
}
