/**
 * zarrita 的 zstd 解码换成 zstddec。
 *
 * zarrita 默认用 numcodecs 的 zstd（含编码器，约 757 KB）；这里只需要解码，
 * zstddec 约 76 KB，WASM 只初始化一次。模块加载时注册，读取前 import 本模块即可。
 */

import { registry } from 'zarrita'
import { execute } from './workers/jobs'
import type { ZarrWorkers } from './workers/zarrWorkerClient'

// Codec registration is global, but the worker and signal belong to the
// page/request that supplied this buffer. Never retain a reader globally.
export const decodeContext = new WeakMap<
  Uint8Array,
  { workers: ZarrWorkers; signal?: AbortSignal }
>()

class ZstdDecodeCodec {
  kind = 'bytes_to_bytes' as const

  static fromConfig(): ZstdDecodeCodec {
    return new ZstdDecodeCodec()
  }

  encode(): never {
    throw new Error('[zarrCodecs] zstd encoding is not supported')
  }

  async decode(bytes: Uint8Array): Promise<Uint8Array> {
    const context = decodeContext.get(bytes)
    if (context && bytes.byteLength >= 32768) {
      return context.workers.run({ kind: 'decode', bytes }, context.signal, [bytes.buffer])
    }
    return (await execute({ kind: 'decode', bytes })) as Uint8Array
  }
}

registry.set('zstd', async () => ZstdDecodeCodec)
registry.set('numcodecs.zstd', async () => ZstdDecodeCodec)
