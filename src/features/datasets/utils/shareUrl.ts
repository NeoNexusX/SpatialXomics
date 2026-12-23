import type { FilePublicId } from '../types/dataset'

/** 数据集分享页的链接，打开后要登录才能看 */
export const datasetShareUrl = (publicId: FilePublicId) => `${window.location.origin}/s/${publicId}`
