import { computed, ref, shallowRef, watch } from 'vue'
import { useAuthStore } from '@/shared/auth/authStore'
import { usePagedList } from '@/shared/composables/usePagedList'
import { DATABASE_SOURCES } from '../sources'
import type {
  DatabaseFilterValue,
  DatabaseFilterValues,
  DatabaseRow,
  DatabaseSource,
} from '../types/database'

// 参考库单页信息量大，不用全局 config.json 的每页条数；后端 size 上限 100
const PAGE_SIZE_OPTIONS = [50, 100]

/** 数据库浏览页的列表状态：当前数据源、关键词和筛选控件、分页 */
export function useDatabaseList() {
  const auth = useAuthStore()
  const activeSource = shallowRef<DatabaseSource>(DATABASE_SOURCES[0]!)
  const keyword = ref('')
  // 键与 activeSource.filterControls 的 key 对应，随「搜索」一并提交
  const filterValues = ref<DatabaseFilterValues>({})

  const { fetchPage, clear, ...list } = usePagedList<DatabaseRow>(
    (page, size) =>
      activeSource.value.fetcher({
        keyword: keyword.value,
        filters: filterValues.value,
        page,
        size,
      }),
    { initialSize: PAGE_SIZE_OPTIONS[0] },
  )

  const setFilter = (key: string, value: DatabaseFilterValue) => {
    filterValues.value[key] = value
  }
  /** 任一筛选控件有值：控制「清除」按钮的显隐 */
  const filtersActive = computed(() =>
    Object.values(filterValues.value).some((v) =>
      typeof v === 'string' ? v !== '' : v.min != null || v.max != null,
    ),
  )

  const handleSearch = () => fetchPage(1)

  /** 清空关键词和筛选控件，然后重拉 */
  const resetSearch = () => {
    keyword.value = ''
    filterValues.value = {}
    return fetchPage(1)
  }

  const switchSource = (source: DatabaseSource) => {
    if (source === activeSource.value) return
    activeSource.value = source
    // 先清空：新数据源取数失败时，不能把旧数据源的行留在新的列下面
    clear()
    resetSearch()
  }

  // 停留期间可能在别的标签页登出或重新登录
  watch(
    () => auth.token,
    (token) => {
      if (token) fetchPage()
      else clear()
    },
    { immediate: true },
  )

  return {
    ...list,
    sources: DATABASE_SOURCES,
    activeSource,
    keyword,
    filterValues,
    filtersActive,
    setFilter,
    pageSizeOptions: PAGE_SIZE_OPTIONS,
    fetchPage,
    switchSource,
    handleSearch,
    resetSearch,
  }
}
