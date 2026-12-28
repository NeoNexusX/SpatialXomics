import type { DonePart } from './ossMultipart'
import { OSS_UPLOAD } from '@/shared/config'
import { readJson } from '@/shared/utils/jsonStorage'

const STORAGE_KEY = 'oss_upload_session_v2'
/** 迁移前版本的会话 key：字段是数字 fileId，无法推导出 publicId —— 只清理，不迁移 */
const LEGACY_STORAGE_KEY = 'oss_upload_session'
/** 旧版本（落盘 OPFS 再整体上传）留下的缓存文件，仅用于清理 */
const LEGACY_OPFS_ZIP_NAME = 'pending_upload.zip'

/** 源文件身份，用于续传时确认用户重新选择的是同一对文件 */
export interface UploadSourceIdentity {
  imzmlName: string
  imzmlSize: number
  ibdName: string
  ibdSize: number
}

export interface UploadSession {
  datasetName: string
  fileHash: string
  /** 预检返回的 public_id（16 位字符串）。旧会话存的是数字 fileId，已整体失效 */
  filePublicId: string
  /**
   * zip 产物的格式版本（写入时 `OSS_UPLOAD.zipFormatVersion` 的值）。
   *
   * 续传依赖「同样的输入 → 同样的 zip 字节」，压缩参数一变旧分片就全部作废。
   * 不记版本号的话，这件事要等到重新压出第一个已完成分片、拿 MD5 对 ETag
   * 才会被发现 —— 用户白压一遍才收到「请重新上传」。
   */
  zipFormatVersion: number
  /** 同上：ibd 是否压缩直接决定 zip 字节，续传必须原样沿用 */
  compressIbd: boolean
  /**
   * 续传需要重新压缩，因此必须记住源文件身份和最终 entry 名 ——
   * entry 名参与 zip 字节，换了名字产物就对不上已上传的分片。
   */
  source: UploadSourceIdentity
  entryNames: { imzmlName: string; ibdName: string }
  ossPath: string
  ossBucket: string
  ossRegion: string
  stsExpiration: string
  accessKeyId: string
  accessKeySecret: string
  stsToken: string
  multipart: {
    uploadId: string
    partSize: number
    doneParts: DonePart[]
  }
}

export function saveUploadSession(session: UploadSession): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session))
}

/** 清掉旧版本会话：旧会话存的是数字 fileId，publicId 迁移后无法安全续传，只能失效 */
function purgeLegacySession(): void {
  localStorage.removeItem(LEGACY_STORAGE_KEY)
}

export function loadUploadSession(): UploadSession | null {
  purgeLegacySession()
  const data = readJson<UploadSession>(STORAGE_KEY)
  if (!data) return null
  // `multipart` 是流式上传引入的字段；旧格式（OPFS 缓存 + checkpoint）缺少它，直接丢弃。
  // 注意这里不能要求 uploadId 非空 —— 用户取消后 resetSessionForReupload() 会把它清空，
  // 但会话本身仍然有效（保留 filePublicId 与 STS，下次续传重开一轮 multipart）。
  if (!data.filePublicId || !data.fileHash) return null
  // 旧分片和 STS 绑定旧对象键，无法续传到解包 FC 接受的 Public ID 路径。
  if (typeof data.ossPath !== 'string' || !data.ossPath.endsWith(`/${data.filePublicId}.zip`))
    return null
  if (!data.source || !Array.isArray(data.multipart?.doneParts)) return null
  // zip 字节的产出参数变了，已上传的分片必然对不上 —— 在这里丢掉，
  // 而不是让用户重压一遍才撞上 MD5 校验失败。
  if (data.zipFormatVersion !== OSS_UPLOAD.zipFormatVersion) return null
  if (data.compressIbd !== OSS_UPLOAD.compressIbd) return null
  return data
}

function clearUploadSession(): void {
  localStorage.removeItem(STORAGE_KEY)
}

/** OSS 凭证过期后这一轮分片就传不了了 */
export function isSessionExpired(session: UploadSession): boolean {
  return new Date(session.stsExpiration).getTime() <= Date.now()
}

/**
 * 删除旧版本遗留在 OPFS 里的压缩缓存。
 *
 * 流式上传不再写 OPFS，但从旧版本升上来的用户浏览器里可能还躺着一个和数据集
 * 同量级的 zip（数 GB），必须主动回收。
 */
async function deleteLegacyOpfsZip(): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory()
    await root.removeEntry(LEGACY_OPFS_ZIP_NAME)
  } catch {
    /* 文件不存在，或浏览器不支持 OPFS */
  }
}

export async function cleanupResumable(): Promise<void> {
  clearUploadSession()
  purgeLegacySession()
  await deleteLegacyOpfsZip()
}

/** 清空分片进度，下次续传重新开一轮 OSS multipart（保留 STS 凭证与 filePublicId） */
export function resetSessionForReupload(): void {
  const session = loadUploadSession()
  if (!session) return
  session.multipart = { uploadId: '', partSize: session.multipart.partSize, doneParts: [] }
  saveUploadSession(session)
}
