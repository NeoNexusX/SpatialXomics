import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useAuthStore } from '@/shared/auth/authStore'
import type { FilterValues } from '@/shared/components/FilterMenu.vue'
import { usePagedList } from '@/shared/composables/usePagedList'
import { deleteCollection, listAllCollections, listCollections } from '../api/collectionApi'
import type { CollectionSummary } from '../types/collection'

/**
 * Collections 列表页：默认浏览全库（/collections/list_all），勾选「只看我的」后换成
 * /collections/list。后端固定按 updated_at 倒序，没有排序参数。
 */
export function useCollectionsPage() {
  const auth = useAuthStore()
  const mineOnly = ref(false)
  const search = ref('')
  // 服务端筛选体，空串和空数组等于不筛选
  const filters = shallowRef<FilterValues>({})
  const activeFilters = computed<FilterValues>(() =>
    // 「只看我的」时面板里没有用户名这一项，之前填的也不能生效，否则列表会莫名变空
    mineOnly.value ? { ...filters.value, owner_username: '' } : filters.value,
  )
  /** 有筛选条件生效，用来区分「还没有集合」和「没有符合条件的」 */
  const filtered = computed(() => Object.values(activeFilters.value).some((v) => v.length > 0))

  const {
    rows: collections,
    fetchPage,
    ...list
  } = usePagedList<CollectionSummary>((page, size) =>
    (mineOnly.value ? listCollections : listAllCollections)(page, size, activeFilters.value),
  )

  // 严格归属（不含 admin），卡片据此显示 My Collection 徽标
  const isMine = (c: CollectionSummary) => !!auth.user && c.ownerUsername === auth.user.username

  // 所有者或管理员才能删除/编辑（列表含他人集合，与后端写权限一致）
  const canEdit = (c: CollectionSummary) => isMine(c) || auth.isAdmin

  /** 应用筛选面板的全部字段（整体替换） */
  function applyFilters(values: FilterValues) {
    filters.value = values
    return fetchPage(1)
  }

  /** 按名称模糊搜索。和筛选面板的 name 是同一个字段，后应用的生效 */
  function handleSearch(query: string) {
    search.value = query
    return applyFilters({ ...filters.value, name: query })
  }

  // 两个接口的数据集不同，页码不可比
  watch(mineOnly, () => fetchPage(1))

  /** 删除集合（不动文件）。成功/失败提示由调用方的 useConfirmDelete 负责 */
  async function removeCollection(publicId: string) {
    await deleteCollection(publicId)
    fetchPage()
  }

  onMounted(() => fetchPage())

  return {
    ...list,
    collections,
    mineOnly,
    search,
    filtered,
    canEdit,
    isMine,
    fetchPage,
    handleSearch,
    applyFilters,
    removeCollection,
  }
}
