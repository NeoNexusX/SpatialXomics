import { reactive, ref } from 'vue'
import { t } from '@/i18n'
import { getCurrentUser, updateUserProfile } from '@/shared/auth/authApi'
import type { UsrProfile } from '@/shared/auth/types'
import { useToast } from '@/shared/composables/useToast'
import { errorText } from '@/shared/utils/errorText'

/** 个人资料页的表单：加载当前用户，保存学术信息 */
export function useUserProfileForm() {
  const { showToast } = useToast()

  const form = reactive<UsrProfile>({
    username: '',
    email: '',
    identity: '',
    institution: '',
    position: '',
    research_field: '',
    region: '',
    orcid: '',
    homepage: '',
  })
  const loaded = ref(false)
  const loadFailed = ref(false)
  const saving = ref(false)

  async function load() {
    loadFailed.value = false
    try {
      const user = await getCurrentUser()
      for (const key of Object.keys(form) as (keyof UsrProfile)[]) form[key] = user[key] || ''
      loaded.value = true
    } catch (error) {
      console.error('Failed to fetch user profile:', error)
      loadFailed.value = true
    }
  }

  async function save() {
    saving.value = true
    try {
      const { email: _email, identity: _identity, ...editable } = form
      await updateUserProfile(editable)
      showToast(t('common.feedback.updated'), 'success')
    } catch (error) {
      showToast(
        t('common.feedback.withDetail', {
          message: t('common.feedback.updateFailed'),
          detail: errorText(error),
        }),
        'error',
      )
    } finally {
      saving.value = false
    }
  }

  return { form, loaded, loadFailed, load, saving, save }
}
