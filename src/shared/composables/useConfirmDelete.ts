import { reactive, ref, shallowReactive } from 'vue'
import { useToast } from '@/shared/composables/useToast'
import { errorText } from '@/shared/utils/errorText'
import { t } from '@/i18n'

interface ConfirmDeleteOptions<Id> {
  onDelete: (id: Id) => Promise<void>
}

/** 列表页的删除确认：确认框的开关、正在删除的项，以及成功和失败的提示 */
export function useConfirmDelete<Id extends string | number = string>({
  onDelete,
}: ConfirmDeleteOptions<Id>) {
  const { showToast } = useToast()
  const isOpen = ref(false)
  // 确认后弹窗立即关闭，前一项还没删完就能去删下一项，所以用集合
  const deletingIds = shallowReactive(new Set<Id>())
  let targetId: Id

  function open(id: Id) {
    targetId = id
    isOpen.value = true
  }

  function cancel() {
    isOpen.value = false
  }

  async function confirm() {
    if (!isOpen.value) return
    const id = targetId
    isOpen.value = false
    deletingIds.add(id)
    try {
      await onDelete(id)
      showToast(t('common.feedback.deleted'), 'success')
    } catch (err) {
      showToast(errorText(err) || t('common.feedback.deleteFailed'), 'error')
      console.error('Delete failed:', err)
    } finally {
      deletingIds.delete(id)
    }
  }

  // 用 reactive 包一层，模板里读 deleteConfirm.isOpen 直接得到布尔值
  return reactive({ isOpen, deletingIds, open, cancel, confirm })
}
