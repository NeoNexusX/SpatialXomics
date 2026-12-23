import { reactive, ref, type Ref } from 'vue'
import type { Page, PageMeta } from '@/shared/api/response'
import { getConfig } from '@/shared/config/runtimeConfig'
import { errorText } from '@/shared/utils/errorText'
import { useLatestRequest } from './useLatestRequest'

const EMPTY_META: PageMeta = { current_page: 1, total_pages: 1, total_records: 0 }

interface PagedListOptions {
  /** 取数失败时显示的文案，缺省用错误自带的说明 */
  errorMessage?: (error: unknown) => string
  initialSize?: number
}

/**
 * 服务端分页列表：当前页的行、加载状态、错误、每页条数和分页信息。
 * 连续触发时只有最后一次请求生效；取数失败时保留原来的行。
 */
export function usePagedList<T>(
  load: (page: number, size: number) => Promise<Page<T>>,
  {
    errorMessage = errorText,
    initialSize = getConfig().pagination.defaultPageSize,
  }: PagedListOptions = {},
) {
  const requests = useLatestRequest()
  const rows = ref([]) as Ref<T[]>
  // 第一次取数之前也算加载中，免得先闪一下空状态
  const loading = ref(true)
  const error = ref('')
  const size = ref(initialSize)
  const meta = reactive<PageMeta>({ ...EMPTY_META })
  // 最近一次请求的页码。取数失败时 meta 还停在旧页，重试要用这个
  let page = 1

  /** 取指定页，缺省刷新当前页 */
  async function fetchPage(target = page): Promise<void> {
    page = target
    const isCurrent = requests.begin()
    loading.value = true
    error.value = ''
    try {
      const result = await load(target, size.value)
      if (!isCurrent()) return
      // 后端原样返回请求的页码：删掉末页最后一行后这一页就空了，退到现在的末页
      const lastPage = Math.max(1, result.meta.total_pages)
      if (target > lastPage) return await fetchPage(lastPage)
      rows.value = result.data
      Object.assign(meta, result.meta)
    } catch (err) {
      if (!isCurrent()) return
      console.error('Failed to load list page:', err)
      error.value = errorMessage(err)
    } finally {
      if (isCurrent()) loading.value = false
    }
  }

  function goToPage(target: number) {
    const clamped = Math.min(Math.max(target, 1), meta.total_pages)
    if (clamped !== page || error.value) return fetchPage(clamped)
  }

  function changeSize(next: number) {
    size.value = next
    return fetchPage(1)
  }

  /** 作废进行中的请求并清空，比如退出登录后 */
  function clear() {
    requests.invalidate()
    page = 1
    rows.value = []
    loading.value = false
    error.value = ''
    Object.assign(meta, EMPTY_META)
  }

  return { rows, loading, error, size, meta, fetchPage, goToPage, changeSize, clear }
}
