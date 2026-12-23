/**
 * Reusable delete-confirmation flow for list pages.
 *
 * Two pages (MyDatasets, WorkspacePage) had identical delete modal + confirm
 * logic copied verbatim. This composable factors out the shared state and
 * ConfirmDialog bindings so the caller only provides the actual delete function.
 */
import { computed, reactive, ref, shallowRef } from 'vue'
import { useToast } from '@/shared/composables/useToast'
import { t } from '@/i18n'

export interface UseConfirmDeleteOptions<Id> {
  /** Called with the confirmed id; should return a promise. */
  onDelete: (id: Id) => Promise<void>
}

export function useConfirmDelete<Id extends string | number = string>(options: UseConfirmDeleteOptions<Id>) {
  const { showToast } = useToast()

  const isOpen = ref(false)
  const targetId = shallowRef<Id | null>(null)
  const deleting = ref(false)
  /** 正在删除的那一项，列表可以据此把它置灰 */
  const deletingId = computed(() => (deleting.value ? targetId.value : null))

  function open(id: Id) {
    targetId.value = id
    isOpen.value = true
  }

  function cancel() {
    isOpen.value = false
    targetId.value = null
  }

  async function confirm() {
    if (targetId.value == null) return
    const id = targetId.value
    isOpen.value = false
    deleting.value = true
    try {
      await options.onDelete(id)
      showToast(t('common.feedback.deleted'), 'success')
    } catch (err: any) {
      showToast(err?.message ?? t('common.feedback.deleteFailed'), 'error')
      console.error('Delete failed:', err)
    } finally {
      deleting.value = false
      targetId.value = null
    }
  }

  // reactive() 深度解包内部 ref：模板里 `deleteConfirm.isOpen` 拿到的是布尔值
  // 而非 Ref 对象（Ref 对象永远 truthy，会让对话框关不掉、loading 永真）。
  return reactive({ isOpen, deleting, deletingId, open, cancel, confirm })
}
