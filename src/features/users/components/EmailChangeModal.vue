<script setup lang="ts">
import { reactive, ref, watch } from 'vue'
import VerificationCodeInput from '@/features/auth/components/VerificationCodeInput.vue'
import { useFormValidation } from '@/features/auth/composables/useFormValidation'
import { CODE_RULE, PROFILE_EMAIL_RULE } from '@/features/auth/constants/validationRules'
import { t } from '@/i18n'
import { updateUserProfile } from '@/shared/auth/authApi'
import ConfirmDialog from '@/shared/components/ConfirmDialog.vue'
import IconInput from '@/shared/components/IconInput.vue'
import { useSendEmailCode } from '@/shared/composables/useSendEmailCode'
import { useToast } from '@/shared/composables/useToast'
import { SESSION_KEYS } from '@/shared/config'
import { errorText } from '@/shared/utils/errorText'

/** 修改邮箱。弹窗关闭后组件仍挂载，重发倒计时才不会因为重新打开而清零 */
const props = defineProps<{ open: boolean; username: string }>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'changed', email: string): void
}>()

const { showToast } = useToast()
const codeSender = useSendEmailCode({
  sessionKey: SESSION_KEYS.profileEmailCode,
  purpose: 'update',
  successMessage: () => t('auth.code.sentCheckEmail'),
})
const form = reactive({ email: '', verify_code: '' })
const { field, validate, reset } = useFormValidation(form, {
  email: PROFILE_EMAIL_RULE,
  verify_code: CODE_RULE,
})
const saving = ref(false)

watch(() => props.open, reset)

function sendCode() {
  if (validate(['email'])) codeSender.send(form.email)
}

async function submit() {
  if (!validate()) return
  saving.value = true
  try {
    await updateUserProfile({ username: props.username, ...form })
    showToast(t('common.feedback.updated'), 'success')
    emit('changed', form.email)
    emit('close')
  } catch (error) {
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
    :title="$t('users.changeEmail.title')"
    :loading="saving"
    @confirm="submit"
    @cancel="emit('close')"
  >
    <p class="mb-4">{{ $t('users.changeEmail.hint') }}</p>
    <div class="flex flex-col gap-4">
      <IconInput
        v-bind="field('email')"
        icon-type="email"
        type="email"
        required
        validator
        :placeholder="$t('users.changeEmail.newEmail')"
      />
      <VerificationCodeInput
        v-bind="field('verify_code')"
        required
        validator
        :sender="codeSender"
        @send="sendCode"
      />
    </div>
  </ConfirmDialog>
</template>
