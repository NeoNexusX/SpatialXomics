<script setup lang="ts">
import IconInput from '@/shared/components/IconInput.vue'
import { getAppName } from '@/shared/config/appName'
import type { RegisterFormState } from '../composables/useRegisterForm'
import NewPasswordFields from './NewPasswordFields.vue'
import VerificationCodeInput from './VerificationCodeInput.vue'

/** 注册页左栏：账号信息 */
defineProps<{ state: RegisterFormState }>()
</script>

<template>
  <div
    class="w-full lg:w-1/2 p-5 sm:p-8 md:p-10 flex flex-col flex-1 min-h-0 border-b lg:border-b-0 lg:border-r border-base-200"
  >
    <div class="min-h-[72px] mb-4">
      <h2
        class="kawaru-text-page-title leading-[1.15] font-bold bg-gradient-to-r from-primary to-secondary bg-clip-text text-transparent w-fit"
      >
        {{ $t('auth.register.title') }}
      </h2>
      <p class="kawaru-text-100 text-base-content/70 mt-5 mb-5">
        {{ $t('auth.register.subtitle', { app: getAppName() }) }}
      </p>
    </div>

    <div class="flex flex-col gap-5 *:min-h-[56px]">
      <IconInput
        v-bind="state.field('username')"
        icon-type="user"
        autocomplete="username"
        required
        validator
        :placeholder="$t('common.field.username')"
      />
      <IconInput
        v-bind="state.field('email')"
        icon-type="email"
        type="email"
        autocomplete="email"
        required
        validator
        :placeholder="$t('common.field.email')"
      />
      <NewPasswordFields
        :field="state.field"
        :password="state.form.password"
        :placeholder="$t('common.field.password')"
        :confirm-placeholder="$t('auth.field.confirmPassword')"
      />
      <VerificationCodeInput
        v-bind="state.field('verify_code')"
        required
        validator
        :sender="state.codeSender"
        @send="state.sendCode"
      />
    </div>

    <div class="mt-auto pt-6 flex items-center justify-center kawaru-text-87">
      <span class="opacity-70">{{ $t('auth.register.haveAccount') }}</span>
      <router-link
        :to="{ path: '/login', query: $route.query }"
        class="link link-primary font-bold ml-1 no-underline hover:underline"
      >
        {{ $t('auth.register.signIn') }}
      </router-link>
    </div>
  </div>
</template>
