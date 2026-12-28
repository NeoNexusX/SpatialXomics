<script setup lang="ts">
import IconInput from '@/shared/components/IconInput.vue'
import type { useFormValidation } from '../composables/useFormValidation'
import PasswordStrength from './PasswordStrength.vue'

type PasswordField = 'password' | 'confirm_password'

/** 新密码、强度条和确认密码，注册、找回密码和修改密码共用。放在带间距的纵向 flex 里 */
defineProps<{
  field: ReturnType<typeof useFormValidation<PasswordField>>['field']
  password: string
  placeholder: string
  confirmPlaceholder: string
}>()
</script>

<template>
  <div class="flex flex-col gap-1">
    <IconInput
      v-bind="field('password')"
      icon-type="password"
      type="password"
      autocomplete="new-password"
      required
      validator
      :placeholder="placeholder"
    />
    <PasswordStrength :password="password" />
  </div>
  <IconInput
    v-bind="field('confirm_password')"
    icon-type="password"
    type="password"
    autocomplete="new-password"
    required
    validator
    :placeholder="confirmPlaceholder"
  />
</template>
