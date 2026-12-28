import type OSS from 'ali-oss'
import { OSS_UPLOAD } from '@/shared/config'
import type { PartRetryInfo } from './imzmlHelper'
import { isAbortLike } from './uploadAbort'
import { errorText } from '@/shared/utils/errorText'
import { sleep } from '@/shared/utils/sleep'
import { t } from '@/i18n'

export interface DonePart {
  number: number
  etag: string
}

export interface MultipartUploadSession {
  readonly uploadId: string
  /** 已确认落到 OSS 的分片，按上传完成顺序追加（并发上传会乱序） */
  readonly doneParts: DonePart[]
  uploadPart(partNo: number, blob: Blob): Promise<void>
  complete(): Promise<void>
  abort(): Promise<void>
}

/** OSS 的 ETag 带引号且大小写不定，比较前统一 */
export function normalizeEtag(etag: string): string {
  return etag.replace(/"/g, '').trim().toUpperCase()
}

/** 第 `retryIndex` 次重试之前要等多久：1s、2s、4s…… 封顶 8s */
const backoffMs = (retryIndex: number) => Math.min(1000 * 2 ** retryIndex, 8000)

/**
 * 打开（或接续）一次 OSS 分片上传。
 *
 * 与 `client.multipartUpload()` 的区别：那个 API 要求先有一个完整的 File，
 * 这里则是外部把分片一片片喂进来，配合压缩流实现「边压边传、不落盘」。
 *
 * 单片失败会带指数退避重试 `OSS_UPLOAD.partRetries` 次（当前 = 1，共 2 次尝试），
 * 每次都通过 `onRetry` 上报，UI 据此显示「第 N 片失败，正在第 X/Y 次重试」。
 *
 * 任一分片耗尽尝试次数即抛出，上层据此停掉整条流水线并保留会话供续传 ——
 * 不需要单独的熔断逻辑，第一个耗尽的分片已经把整轮停掉了。
 */
export async function openMultipartSession(
  client: OSS,
  ossPath: string,
  existing: { uploadId: string; doneParts: DonePart[] } | undefined,
  signal: AbortSignal,
  /** 分片重试中（非致命）；重试成功后以 null 调用一次，让界面清掉告警 */
  onRetry: (info: PartRetryInfo | null) => void,
): Promise<MultipartUploadSession> {
  const uploadId = existing?.uploadId ?? (await client.initMultipartUpload(ossPath)).uploadId
  const doneParts: DonePart[] = existing ? [...existing.doneParts] : []

  return {
    uploadId,
    doneParts,

    async uploadPart(partNo, blob) {
      let lastError: unknown
      let retried = false

      for (let attempt = 0; attempt <= OSS_UPLOAD.partRetries; attempt++) {
        // ali-oss 在浏览器端取消不了已发出的请求，中止只能拦住退避等待和后续尝试
        if (attempt > 0) await sleep(backoffMs(attempt - 1), signal)
        signal.throwIfAborted()
        try {
          const result = await client.uploadPart(ossPath, uploadId, partNo, blob, 0, blob.size, {
            timeout: OSS_UPLOAD.partTimeout,
            // 把 ali-oss 浏览器端的默认值手动补回来：它的两个高层入口（put、
            // multipartUpload）都默认关掉 Content-MD5，因为浏览器里只能用纯 JS
            // 算，而底层的 uploadPart 只是原样转发 options、没有这层包装。
            // 我们为了不落盘必须走底层 API，于是附带丢掉了这个默认值。
            //
            // 开着的代价实测：每片 50MB 阻塞主线程约 600ms，且中间会展开成
            // 一千二百万元素的 JS 数组（堆尖峰 357MB）。
            // 关掉之后完整性由 TLS 和 OSS 返回的 ETag（即分片 MD5）保证。
            disabledMD5: true,
          })
          // 中止期间完成的分片不记账：它对应的 uploadId 可能马上就被作废了
          signal.throwIfAborted()
          doneParts.push({ number: partNo, etag: result.etag })
          if (retried) onRetry(null)
          return
        } catch (err) {
          if (isAbortLike(err)) throw err
          lastError = err
          if (attempt < OSS_UPLOAD.partRetries) {
            retried = true
            onRetry({
              partNo,
              attempt: attempt + 1,
              maxAttempts: OSS_UPLOAD.partRetries + 1,
              reason: errorText(err),
              nextRetryInMs: backoffMs(attempt),
            })
          }
        }
      }
      throw new Error(
        t('upload.error.partFailed', {
          part: partNo,
          attempts: OSS_UPLOAD.partRetries + 1,
          detail: errorText(lastError),
        }),
      )
    },

    async complete() {
      // 这里刻意不排序：ali-oss 的 completeMultipartUpload 内部已经 concat 出副本、
      // 按 number 升序排过并去重（见 ali-oss/lib/common/multipart.js），
      // 再排一次纯属重复。原数组不会被它改动。
      await client.completeMultipartUpload(ossPath, uploadId, doneParts)
    },

    async abort() {
      await client.abortMultipartUpload(ossPath, uploadId)
    },
  }
}
