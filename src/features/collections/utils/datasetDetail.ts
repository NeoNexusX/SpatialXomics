import { vocabLabel } from '@/features/datasets/constants/vocabLabels'
import type { File } from '@/features/datasets/types/dataset'

/** 数据集名称下面的一行说明：物种 · 提交者 */
export const datasetDetail = (dataset: File) =>
  [vocabLabel(dataset.organism), dataset.submitter].filter(Boolean).join(' · ')
