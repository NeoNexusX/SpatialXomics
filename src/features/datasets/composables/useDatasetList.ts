import { t } from '@/i18n'
import type { Page } from '@/shared/api/response'
import { usePagedList } from '@/shared/composables/usePagedList'
import type { FileListSort } from '../api/datasetApi'
import { mapItemToDataset } from '../mappers/datasetMapper'
import type { File, FilePublicResponse } from '../types/dataset'

type DatasetFilters = Record<string, string | string[]>

type DatasetFetcher = (
  filters: DatasetFilters,
  page: number,
  size: number,
  sort: FileListSort,
) => Promise<Page<FilePublicResponse>>

/** 数据集的分页列表：在 usePagedList 上加筛选、服务端排序和行映射 */
export function useDatasetList(fetcher: DatasetFetcher, defaultFilters: DatasetFilters = {}) {
  let filters = defaultFilters
  let sort: FileListSort = { sortBy: 'uploaded_at', order: 'desc' }

  const {
    rows: datasets,
    fetchPage,
    ...list
  } = usePagedList<File>(
    async (page, size) => {
      const { data, meta } = await fetcher(filters, page, size, sort)
      return { data: data.map(mapItemToDataset), meta }
    },
    {
      // 状态码、堆栈这类底层原因不给用户看，只进控制台
      errorMessage: () => t('common.feedback.loadFailed', { target: t('datasets.list.target') }),
    },
  )

  /** 合并筛选条件，回到第 1 页 */
  function applyFilters(payload: DatasetFilters) {
    filters = { ...filters, ...payload }
    return fetchPage(1)
  }

  function applySort(next: FileListSort) {
    sort = next
    return fetchPage(1)
  }

  return { ...list, datasets, fetchPage, applyFilters, applySort }
}
