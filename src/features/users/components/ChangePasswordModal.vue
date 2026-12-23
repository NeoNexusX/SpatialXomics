<script setup lang="ts">
import { reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import NewPasswordFields from '@/features/auth/components/NewPasswordFields.vue'
import { useFormValidation } from '@/features/auth/composables/useFormValidation'
import { CONFIRM_PASSWORD_RULE, PASSWORD_RULE } from '@/features/auth/constants/validationRules'
import { t } from '@/i18n'
import { updateUserProfile } from '@/shared/auth/authApi'
import { useAuthStore } from '@/shared/auth/authStore'
import ConfirmDialog from '@/shared/components/ConfirmDialog.vue'
import { useToast } from '@/shared/composables/useToast'
import { errorText } from '@/shared/utils/errorText'

/** 修改密码，成功后退出登录 */
const props = defineProps<{ open: boolean; username: string }>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const router = useRouter()
const authStore = useAuthStore()
const { showToast } = useToast()
const form = reactive({ password: '', confirm_password: '' })
const { field, validate, reset } = useFormValidation(form, {
  password: PASSWORD_RULE,
  confirm_password: CONFIRM_PASSWORD_RULE,
})
const saving = ref(false)

watch(() => props.open, reset)

async function submit() {
  if (!validate()) return
  saving.value = true
  try {
    await updateUserProfile({ username: props.username, password: form.password })
    showToast(t('users.toast.passwordChanged'), 'success')
    emit('close')
    setTimeout(async () => {
      await authStore.logout()
      router.push('/login')
    }, 1500)
  } catch (error) {
    // 不打印 error：它的 config 里带着新密码
    showToast(errorText(error), 'error')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <ConfirmDialog
    v-if="open"
    open
    :title="$t('users.changePassword.title')"
    :confirm-label="$t('users.changePassword.submit')"
    :loading="saving"
    @confirm="submit"
    @cancel="emit('close')"
  >
    <p class="mb-4">{{ $t('users.changePassword.hint') }}</p>
    <div class="flex flex-col gap-4">
      <NewPasswordFields
        :field="field"
        :password="form.password"
        :placeholder="$t('auth.field.newPassword')"
        :confirm-placeholder="$t('auth.field.confirmNewPassword')"
      />
    </div>
  </ConfirmDialog>
</template>
