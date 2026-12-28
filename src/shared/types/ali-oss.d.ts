/** ali-oss v6.23 浏览器端类型，只声明分片上传用到的 API */
declare module 'ali-oss' {
  interface OssOptions {
    region: string
    accessKeyId: string
    accessKeySecret: string
    stsToken?: string
    bucket: string
    /** 使用 HTTPS */
    secure?: boolean
    timeout?: number
    /** v4 签名（推荐开启） */
    authorizationV4?: boolean
    /** 自定义 endpoint（自建 / 加速域名），不填则由 region 推导 */
    endpoint?: string
  }

  class OSS {
    constructor(options: OssOptions)

    initMultipartUpload(name: string): Promise<{ uploadId: string }>

    /** 内部按 [start, end) 切 `file`；传已经切好的 Blob 时 start = 0、end = blob.size */
    uploadPart(
      name: string,
      uploadId: string,
      partNo: number,
      file: Blob,
      start: number,
      end: number,
      options?: { timeout?: number; disabledMD5?: boolean },
    ): Promise<{
      /** 形如 `"D41D8CD98F00B204E9800998ECF8427E"`，带引号 */
      etag: string
    }>

    completeMultipartUpload(
      name: string,
      uploadId: string,
      parts: { number: number; etag: string }[],
    ): Promise<unknown>

    abortMultipartUpload(name: string, uploadId: string): Promise<unknown>
  }

  export default OSS
}
