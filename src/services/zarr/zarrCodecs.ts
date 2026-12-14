/**
 * zarrita 的 zstd 解码换成 zstddec。
 *
 * zarrita 默认用 numcodecs 的 zstd（含编码器，约 757 KB）；这里只需要解码，
 * zstddec 约 76 KB，WASM 只初始化一次。模块加载时注册，读取前 import 本模块即可。
 */

import { registry } from 'zarrita'
import { ZSTDDecoder } from 'zstddec'

let decoderPromise: Promise<ZSTDDecoder> | null = null

function getZstdDecoder(): Promise<ZSTDDecoder> {
  if (!decoderPromise) {
    const decoder = new ZSTDDecoder()
    decoderPromise = decoder.init().then(() => decoder)
  }
  return decoderPromise
}

class ZstdDecodeCodec {
  kind = 'bytes_to_bytes' as const

  static fromConfig(): ZstdDecodeCodec {
    return new ZstdDecodeCodec()
  }

  encode(): never {
    throw new Error('[zarrCodecs] zstd encoding is not supported')
  }

  async decode(bytes: Uint8Array): Promise<Uint8Array> {
    return (await getZstdDecoder()).decode(bytes)
  }
}

registry.set('zstd', async () => ZstdDecodeCodec)
registry.set('numcodecs.zstd', async () => ZstdDecodeCodec)
