import { computed, onMounted, shallowRef, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '@/shared/auth/authStore'
import { useLatestRequest } from '@/shared/composables/useLatestRequest'
import { httpStatus } from '@/shared/utils/httpStatus'
import { collectionErrorMessage, getPublicCollection } from '../api/collectionApi'
import type { CollectionDetail } from '../types/collection'
import { t } from '@/i18n'

/**
 * 集合详情（overview 页和公开分享页共用），public_id 取自路径参数。
 * 读取走公开接口：认证版 GET /collections/{public_id} 只给 owner 看，看不了别人的集合。
 * 写操作成功后把响应直接赋给 detail。
 */
export function useCollectionDetail() {
  const auth = useAuthStore()
  const route = useRoute()

  const detail = shallowRef<CollectionDetail | null>(null)
  const loading = ref(false)
  const error = ref('')
  const notFound = ref(false)

  const publicId = computed(() => route.params.publicId as string | undefined)

  // 写操作仅限 owner 或 admin（与后端权限一致）
  const canEdit = computed(
    () => !!detail.value && (detail.value.isOwner || auth.isAdmin),
  )

  const requests = useLatestRequest()

  async function fetch() {
    // 离开页面时路径参数先变空
    if (!publicId.value) return
    const isCurrent = requests.begin()
    loading.value = true
    error.value = ''
    notFound.value = false
    try {
      const next = await getPublicCollection(publicId.value, { withAuth: auth.isAuthenticated })
      if (isCurrent()) detail.value = next
    } catch (err) {
      if (!isCurrent()) return
      notFound.value = httpStatus(err) === 404
      error.value = collectionErrorMessage(err, t('common.state.error'))
    } finally {
      if (isCurrent()) loading.value = false
    }
  }

  onMounted(fetch)
  // 同一路由换了参数时组件不会重建（如浏览器前进后退）
  watch(publicId, fetch)

  return { detail, loading, error, notFound, canEdit, fetch }
}
