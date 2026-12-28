import { computed, ref, watch } from 'vue'
import { t } from '@/i18n'
import { listPublicFiles } from '@/features/datasets/api/datasetApi'
import { useDatasetList } from '@/features/datasets/composables/useDatasetList'
import type { File } from '@/features/datasets/types/dataset'
import { useToast } from '@/shared/composables/useToast'
import { COLLECTION_MEMBER_LIMIT } from '../constants/collectionLimits'
import { useOrderedSelection } from './useOrderedSelection'

export type CollectionDatasetPicker = ReturnType<typeof useCollectionDatasetPicker>

/**
 * 往集合里挑数据集：公开、已完成上传的 imzML，按选择顺序多选。
 * 创建页和 overview 的「添加成员」弹窗共用。
 * @param max 最多还能选多少个，每次勾选时求值
 */
export function useCollectionDatasetPicker(max: () => number = () => COLLECTION_MEMBER_LIMIT) {
  const { showToast } = useToast()
  const { datasets, loading, error, meta, size, fetchPage, goToPage, changeSize, applyFilters } =
    useDatasetList(listPublicFiles, { experiment_type: 'imzML' })
  const selection = useOrderedSelection<File>(max)

  const query = ref('')
  watch(query, (value, _previous, onCleanup) => {
    const timer = setTimeout(() => applyFilters({ filename: value.trim() }), 300)
    onCleanup(() => clearTimeout(timer))
  })

  /** 取消选中始终允许；到上限后追加会被拒绝并提示 */
  function toggle(file: File) {
    if (selection.toggle(file)) return
    showToast(t('collections.validation.memberLimit', { max: COLLECTION_MEMBER_LIMIT }), 'error')
  }

  return {
    // 列表接口不能按上传状态筛选，这里去掉未完成的，否则保存时会 409。meta 仍是去掉前的总数
    datasets: computed(() => datasets.value.filter((d) => d.status === 'completed')),
    loading,
    error,
    meta,
    size,
    query,
    fetchPage,
    goToPage,
    changeSize,
    selected: selection.selected,
    isSelected: selection.isSelected,
    toggle,
    move: selection.move,
    removeById: selection.removeById,
    clearSelection: selection.clear,
  }
}
