import { useToast } from '@/shared/composables/useToast'
import { t } from '@/i18n'

/** 复制到剪贴板并提示结果 */
export function useCopyToClipboard() {
  const { showToast } = useToast()

  async function write(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text)
      showToast(t('common.feedback.copied'), 'success')
      return true
    } catch (error) {
      console.error('Failed to copy to clipboard:', error)
      return false
    }
  }

  async function copy(text: string): Promise<void> {
    if (!(await write(text))) showToast(t('common.feedback.copyFailed'), 'error')
  }

  /** 复制分享链接。剪贴板用不了时把链接显示出来，方便手动复制；返回是否复制成功 */
  async function copyLink(url: string): Promise<boolean> {
    const copied = await write(url)
    if (!copied) showToast(t('common.feedback.shareLink', { url }), 'info')
    return copied
  }

  return { copy, copyLink }
}
