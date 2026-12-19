/** 输入框的待发送图片：添加（读取并压缩）、移除 */

import { ref } from 'vue'
import { fileToImage, isSupportedImage, type UploadedImage } from '../utils/imageFile'

/** 单条消息图片数上限 */
const MAX_IMAGES_PER_MESSAGE = 4

export function useImageAttachments() {
  const images = ref<UploadedImage[]>([])
  let pending = 0

  async function addFiles(files: File[]): Promise<void> {
    for (const file of files) {
      if (images.value.length + pending >= MAX_IMAGES_PER_MESSAGE) break
      if (!isSupportedImage(file)) continue
      pending++
      try {
        images.value.push(await fileToImage(file))
      } catch {
        // 单个图片读取失败不阻塞其余
      } finally {
        pending--
      }
    }
  }

  function remove(index: number): void {
    images.value.splice(index, 1)
  }

  return { images, addFiles, remove }
}
