import { onMounted, reactive, ref, watchEffect } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/shared/auth/authStore'
import { useConfirmDelete } from '@/shared/composables/useConfirmDelete'
import { usePagedList } from '@/shared/composables/usePagedList'
import { useToast } from '@/shared/composables/useToast'
import { errorText } from '@/shared/utils/errorText'
import {
  deleteAdminUser,
  getUsersClassification,
  listAdminUsers,
  updateUserQuota,
} from '@/features/users/api/userAdminApi'
import type { AdminUser, UserListFilters, UserQuotaLimits } from '@/features/users/types/user'
import { t } from '@/i18n'

const defaultFilters = (): UserListFilters => ({
  username: '',
  status: 'Active',
  institution: '',
  region: '',
})

const quotaOf = (source: Partial<UserQuotaLimits>): UserQuotaLimits => ({
  max_total_file_size: source.max_total_file_size ?? 0,
  max_file_count: source.max_file_count ?? 0,
  max_processing_count: source.max_processing_count ?? 0,
  max_download_count: source.max_download_count ?? 0,
})

/** 用户管理页（路由只放行管理员）：统计、用户列表、配额和删除 */
export function useUserManagement() {
  const authStore = useAuthStore()
  const router = useRouter()
  const { showToast } = useToast()

  const filters = ref(defaultFilters())
  const {
    rows: users,
    fetchPage,
    ...list
  } = usePagedList<AdminUser>((page, size) => listAdminUsers(filters.value, page, size))

  const handleSearch = () => fetchPage(1)

  const resetFilters = () => {
    filters.value = defaultFilters()
    return fetchPage(1)
  }

  // GET /stats/users/classification
  const stats = reactive({ total: 0, admin: 0, regularUsers: 0, instCount: 0 })

  const fetchStats = async () => {
    try {
      const [identityData, institutionData] = await Promise.all([
        getUsersClassification('identity'),
        getUsersClassification('institution'),
      ])
      stats.total = Object.values(identityData).reduce((sum, v) => sum + v, 0)
      stats.admin = identityData.admin ?? 0
      stats.regularUsers = identityData.user ?? 0
      stats.instCount = Object.keys(institutionData).length
    } catch (e) {
      console.error('Failed to fetch user stats:', e)
    }
  }

  const selectedUser = ref<AdminUser | null>(null)
  const quotaLimits = ref(quotaOf({}))
  const quotaLoading = ref(false)

  const openDrawer = (user: AdminUser) => {
    selectedUser.value = user
    quotaLimits.value = quotaOf(user)
  }

  const closeDrawer = () => {
    selectedUser.value = null
  }

  const saveUserQuota = async () => {
    const user = selectedUser.value
    if (!user) return
    quotaLoading.value = true
    try {
      const saved = await updateUserQuota(user.id, quotaLimits.value)
      quotaLimits.value = quotaOf({ ...quotaLimits.value, ...saved })
      // 列表行也更新，否则再次打开抽屉看到的还是旧配额
      Object.assign(user, quotaLimits.value)
      showToast(t('common.feedback.updated'), 'success')
    } catch (err) {
      showToast(errorText(err) || t('common.feedback.updateFailed'), 'error')
    } finally {
      quotaLoading.value = false
    }
  }

  const deleteConfirm = useConfirmDelete({
    onDelete: async (id: number) => {
      await deleteAdminUser(id)
      closeDrawer()
      fetchStats()
      fetchPage()
    },
  })

  const promptDeleteUser = () => {
    if (selectedUser.value) deleteConfirm.open(selectedUser.value.id)
  }

  // 停留期间在别的标签页换成了非管理员账号
  watchEffect(() => {
    if (authStore.user && !authStore.isAdmin) router.replace('/')
  })

  onMounted(() => {
    fetchStats()
    fetchPage()
  })

  return {
    ...list,
    users,
    authStore,
    deleteConfirm,
    filters,
    selectedUser,
    stats,
    fetchPage,
    resetFilters,
    handleSearch,
    openDrawer,
    closeDrawer,
    promptDeleteUser,
    quotaLimits,
    quotaLoading,
    saveUserQuota,
  }
}
