import { computed, shallowRef, type Ref } from 'vue'
import { deleteFile } from '@/features/datasets/api/datasetApi'
import type { ImzmlFilePair } from '../utils/imzmlHelper'
import { sourceIdentityOf, sourceMatches } from '../utils/imzmlOssUpload'
import {
  cleanupResumable,
  isSessionExpired,
  loadUploadSession,
  type UploadSession,
} from '../utils/uploadResume'

/** 没传完的上传。压缩产物不存本地，续传要重新选同一对源文件再压一遍 */
export function useUploadResume(selectedPair: Readonly<Ref<ImzmlFilePair | null>>) {
  const pendingSession = shallowRef<UploadSession | null>(null)

  /** 选对了源文件。这里只比名称和大小，最终以流水线里的哈希为准 */
  const resumeReady = computed(
    () =>
      !!pendingSession.value &&
      !!selectedPair.value &&
      sourceMatches(pendingSession.value.source, sourceIdentityOf(selectedPair.value)),
  )

  const checkResume = () => {
    const session = loadUploadSession()
    pendingSession.value = session && !isSessionExpired(session) ? session : null
    // 没有可续的会话时，顺便清掉过期会话和旧版本留在 OPFS 里的压缩缓存
    if (!pendingSession.value) void cleanupResumable()
  }

  const discardResume = async () => {
    const filePublicId = pendingSession.value?.filePublicId
    pendingSession.value = null
    await cleanupResumable()
    if (filePublicId) await deleteFile(filePublicId).catch(() => {})
  }

  return { pendingSession, resumeReady, checkResume, discardResume }
}
