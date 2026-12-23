import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import type { File } from '../types/dataset'
import {
  FILE_METADATA_KEYS,
  buildFileMetadataPatch,
  changedFileMetadataKeys,
  toFileMetadataDraft,
  validateFileMetadataDraft,
  type FileMetadataDraft,
  type FileMetadataErrors,
  type FileMetadataKey,
} from '../utils/fileMetadataPatch'

/** 草稿、校验和重置；保存、通知和聚焦由弹窗负责 */
export function useFileMetadataDraft(baseline: Readonly<Ref<File | null>>) {
  const draft = ref<FileMetadataDraft | null>(null)
  const inputRevision = shallowRef(0)
  /** 被后端退回的取值和原因，改过对应输入后才不再提示 */
  const rejected = shallowRef<Partial<Record<FileMetadataKey, { value: string; error: string }>>>(
    {},
  )

  function reset() {
    draft.value = baseline.value ? toFileMetadataDraft(baseline.value) : null
    rejected.value = {}
    inputRevision.value++
  }
  watch(baseline, reset, { immediate: true, flush: 'sync' })

  const fieldErrors = computed<FileMetadataErrors>(() => {
    if (!baseline.value || !draft.value) return {}
    const errors: FileMetadataErrors = {}
    for (const key of FILE_METADATA_KEYS) {
      const rejection = rejected.value[key]
      if (rejection?.value === draft.value[key]) errors[key] = rejection.error
    }
    return { ...errors, ...validateFileMetadataDraft(baseline.value, draft.value) }
  })
  const hasFieldErrors = computed(() => Object.keys(fieldErrors.value).length > 0)

  const patchPayload = computed(() =>
    baseline.value && draft.value ? buildFileMetadataPatch(baseline.value, draft.value) : {},
  )
  const changeCount = computed(() => Object.keys(patchPayload.value).length)
  /** 改回等价的数值（50 → 50.0）没有载荷，但仍然可以重置 */
  const canReset = computed(
    () =>
      !!baseline.value &&
      !!draft.value &&
      changedFileMetadataKeys(baseline.value, draft.value).length > 0,
  )

  /** 记下后端退回的字段，返回其中第一个 */
  function rejectFields(errors: FileMetadataErrors, submitted: FileMetadataDraft) {
    rejected.value = Object.fromEntries(
      Object.entries(errors).map(([key, error]) => [
        key,
        { value: submitted[key as FileMetadataKey], error },
      ]),
    )
    return FILE_METADATA_KEYS.find((key) => errors[key])
  }

  return {
    draft,
    inputRevision,
    fieldErrors,
    hasFieldErrors,
    patchPayload,
    changeCount,
    canReset,
    reset,
    rejectFields,
  }
}
