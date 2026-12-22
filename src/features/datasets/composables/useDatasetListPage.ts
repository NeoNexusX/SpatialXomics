import { computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/shared/auth/authStore'
import { useConfirmDelete } from '@/shared/composables/useConfirmDelete'
import { useUserQuota } from '@/shared/composables/useUserQuota'
import { deleteFile, listFiles, listUserFiles } from '../api/datasetApi'
import { createDefaultDatasetFilters } from '../constants/datasetMetadata'
import type { File } from '../types/dataset'
import { useDatasetList, type DatasetFetcher } from './useDatasetList'

export type DatasetSource = 'my' | 'public'

export function useDatasetListPage(source: DatasetSource) {
  const router = useRouter()
  const auth = useAuthStore()
  const isMine = source === 'my'
  const canEdit = computed(() => isMine || auth.isAdmin)
  const { quota, fetchQuota } = useUserQuota()
  const fetcher: DatasetFetcher = (filters, page, size, sort) =>
    isMine
      ? listUserFiles({ ...filters, username: auth.user?.username ?? '' }, page, size, sort)
      : listFiles(filters, page, size, true, sort)

  const { fetchFiles, applyFilters, ...list } = useDatasetList(fetcher, {
    defaultFilters: createDefaultDatasetFilters(),
  })

  // 首次加载、上传、删除和手动刷新才需要同步配额。搜索和翻页只取列表。
  function refreshCurrentPage() {
    if (isMine) fetchQuota()
    return fetchFiles()
  }

  onMounted(() => {
    if (!auth.user && auth.token) auth.fetchUser().finally(refreshCurrentPage)
    else refreshCurrentPage()
  })

  const deleteConfirm = isMine
    ? useConfirmDelete({
        async onDelete(id) {
          await deleteFile(id)
          refreshCurrentPage()
        },
      })
    : null

  function handleApplyFilters(filters: Record<string, unknown>) {
    applyFilters(filters)
    fetchFiles()
  }

  function handleSearch(query: string) {
    handleApplyFilters({ filename: query || '' })
  }

  // 保存后只替换当前页中对应的卡片。
  function handleMetadataSaved(file: File) {
    const items = list.datasets.value
    const index = items.findIndex((item) => item.publicId === file.publicId)
    if (index !== -1) items[index] = file
  }

  // 新标签页无法读取来源页的 history.state，通过 query 恢复返回路径。
  function viewOverview(publicId: string) {
    const { href } = router.resolve({
      name: 'DatasetOverview',
      params: { publicId },
      query: { source },
    })
    window.open(href, '_blank', 'noopener')
  }

  return {
    ...list,
    isMine,
    canEdit,
    quota,
    deleteConfirm,
    handleSearch,
    handleApplyFilters,
    refreshCurrentPage,
    handleMetadataSaved,
    viewOverview,
  }
}
