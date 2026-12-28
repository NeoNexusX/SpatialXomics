import { computed, onMounted, reactive } from 'vue'
import {
  deleteProcess,
  getProcessingStats,
  listMyProcesses,
  type ProcessRunFilter,
} from '@/features/datasets/api/datasetApi'
import type { ProcessItem } from '@/features/datasets/types/dataset'
import { usePagedList } from '@/shared/composables/usePagedList'
import { parseAlgorithms } from '@/shared/utils/methodsNormalize'
import { parseUtcDate } from '@/shared/utils/date'
import { formatDate, formatTime } from '@/shared/utils/format'
import { t } from '@/i18n'

export interface TaskRow {
  publicId: string
  name: string
  dataset: string
  filePublicId: string
  methods: string[]
  status: string
  createdDate: string
  createdTime: string
  createdAt: string
  finishedDate: string
  finishedTime: string
  errorMessage: string | null
}

function toTaskRow(p: ProcessItem): TaskRow {
  const createdDate = parseUtcDate(p.created_at)
  const finishedDate = parseUtcDate(p.finished_at)
  return {
    publicId: p.public_id,
    name: t('workspace.table.processName', { id: p.public_id.slice(0, 8) }),
    dataset: (p.filename || t('workspace.table.unknownFile')).replace(/\.[^.]+$/, ''),
    filePublicId: p.source_file_public_id,
    methods: parseAlgorithms(p.params_json),
    status: p.status,
    createdDate: formatDate(createdDate),
    createdTime: formatTime(createdDate),
    createdAt: p.created_at,
    finishedDate: formatDate(finishedDate),
    finishedTime: formatTime(finishedDate),
    errorMessage: p.error_message || null,
  }
}

export function useWorkspaceDashboard() {
  // 只按源文件名匹配：RunFilter 各字段之间是 AND，再带上 params 会互相收窄
  let filter: ProcessRunFilter = {}

  const {
    rows: processes,
    fetchPage,
    ...list
  } = usePagedList<ProcessItem>((page, size) => listMyProcesses(page, size, filter))

  /** 后端已按最新在前返回，直接映射 */
  const recentResults = computed(() => processes.value.map(toTaskRow))

  const summary = reactive({ running: 0, completed: 0, failed: 0 })

  async function fetchStats() {
    try {
      const stats = await getProcessingStats()
      summary.running = stats.processing ?? 0
      summary.completed = stats.completed ?? 0
      summary.failed = stats.failed ?? 0
    } catch (e) {
      console.error('Failed to fetch processing stats:', e)
    }
  }

  /** 提交搜索：按文件名模糊匹配，回到第 1 页；空串清空筛选 */
  function applySearch(query: string) {
    const filename = query.trim()
    filter = filename ? { filename } : {}
    return fetchPage(1)
  }

  async function deleteResult(id: string) {
    await deleteProcess(id)
    fetchStats()
    fetchPage()
  }

  onMounted(() => {
    fetchStats()
    fetchPage()
  })

  return { ...list, recentResults, summary, fetchPage, deleteResult, applySearch }
}
