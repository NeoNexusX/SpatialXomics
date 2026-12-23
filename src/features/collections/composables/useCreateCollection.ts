import { computed, onMounted, reactive, ref } from 'vue'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import { useToast } from '@/shared/composables/useToast'
import { collectionErrorMessage, createCollection } from '../api/collectionApi'
import { METADATA_FIELDS, hasMetadataValue } from '../constants/metadataFields'
import { buildCollectionCreatePayload, toMetadataDraft } from '../utils/metadataPatch'
import type { CollectionMetadataDraft } from '../types/collection'
import { useCollectionDatasetPicker } from './useCollectionDatasetPicker'
import { useDerivedMetadataSync } from './useDerivedMetadataSync'
import { t } from '@/i18n'

/** 创建集合页（/collections/new）：挑选和排序数据集、填写元数据、提交，以及未保存时的离开确认 */
export function useCreateCollection() {
  const router = useRouter()
  const { showToast } = useToast()
  const picker = useCollectionDatasetPicker()
  const { selected } = picker

  const organismCount = computed(
    () => new Set(selected.value.map((d) => d.organism).filter(Boolean)).size,
  )

  // name / description 与学术字段同一份草稿
  const metadata = reactive<CollectionMetadataDraft>(toMetadataDraft({ name: '' }))

  // 可从选中数据集推导的 8 个 list 字段：自动预填，用户手改后该字段被接管。
  // 取去重并集，成员取值不同就多个值——集合元数据的语义是「涵盖的取值集合」。
  const derivedDraft = metadata as unknown as Record<string, string[]>
  const { editedKeys, resetDerivedField } = useDerivedMetadataSync(selected, derivedDraft)

  const isDirty = computed(
    () =>
      selected.value.length > 0 ||
      Object.values(metadata).some((v) =>
        Array.isArray(v) ? v.length > 0 : String(v).trim() !== '',
      ),
  )
  // 前端必填：name + 选中数据集 + 字段表标记 required 的学术字段（member_type /
  // collection_type、sample 组与 acquisition 组；Growth Conditions / Tissue
  // Modification 除外）。后端不变。
  const canCreate = computed(
    () =>
      metadata.name.trim() !== '' &&
      selected.value.length > 0 &&
      METADATA_FIELDS.every((f) => !f.required || hasMetadataValue(metadata, f)),
  )

  const saving = ref(false)
  // 提交成功后的跳转不再触发离开确认（此刻 isDirty 仍为 true）
  let saved = false

  async function submit() {
    if (!canCreate.value || saving.value) return
    saving.value = true
    try {
      // file_public_ids 的顺序就是成员顺序；元数据一起提交，空值不发
      const detail = await createCollection(
        buildCollectionCreatePayload(
          metadata,
          selected.value.map((d) => d.publicId),
        ),
      )
      showToast(t('common.feedback.created'), 'success')
      saved = true
      router.replace({
        name: 'CollectionOverview',
        params: { publicId: detail.publicId },
      })
    } catch (err) {
      showToast(collectionErrorMessage(err, t('common.feedback.createFailed')), 'error')
    } finally {
      saving.value = false
    }
  }

  // 有未保存的内容时，先弹确认框，由 answerLeave 决定放行还是留下
  const showLeaveConfirm = ref(false)
  let resolveLeave: (leave: boolean) => void

  onBeforeRouteLeave(() => {
    if (saved || !isDirty.value) return true
    showLeaveConfirm.value = true
    return new Promise<boolean>((resolve) => {
      resolveLeave = resolve
    })
  })

  function answerLeave(leave: boolean) {
    showLeaveConfirm.value = false
    resolveLeave(leave)
  }

  onMounted(() => picker.fetchPage())

  return {
    picker,
    organismCount,
    metadata,
    /** 与识别值不一致（用户手改）的字段键，驱动「恢复为自动识别值」提示 */
    editedKeys,
    resetDerivedField,
    canCreate,
    submit,
    saving,
    showLeaveConfirm,
    answerLeave,
  }
}
