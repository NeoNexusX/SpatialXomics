<script setup lang="ts">
import { I18nT } from 'vue-i18n'
import IconInput from '@/shared/components/IconInput.vue'
import { useForgotPassword } from '../composables/useForgotPassword'
import NewPasswordFields from './NewPasswordFields.vue'
import VerificationCodeInput from './VerificationCodeInput.vue'

const { form, field, step, codeSender, sendCode, submitting, submit } = useForgotPassword()
</script>

<template>
  <div
    class="card max-w-md w-full flex flex-col gap-5 bg-base-100 shadow-xl p-5 sm:p-8 rounded-box border border-base-200 kawaru-text-100"
  >
    <div class="text-center">
      <h2 class="kawaru-text-150 font-bold">{{ $t('auth.forgot.title') }}</h2>
      <p v-if="step === 'email'" class="text-base-content/60 mt-2 kawaru-text-87">
        {{ $t('auth.forgot.emailHint') }}
      </p>
      <!-- 邮箱在句中的位置随语言变化，用 I18nT 的具名插槽把加粗的邮箱嵌进译文 -->
      <I18nT
        v-else
        keypath="auth.forgot.codeHint"
        tag="p"
        scope="global"
        class="text-base-content/60 mt-2 kawaru-text-87"
      >
        <template #email>
          <span class="font-semibold text-base-content">{{ form.email }}</span>
        </template>
      </I18nT>
    </div>

    <template v-if="step === 'email'">
      <IconInput
        v-bind="field('email')"
        icon-type="email"
        type="email"
        required
        validator
        :placeholder="$t('common.field.email')"
      />
      <button
        class="btn btn-primary w-full mt-2 kawaru-text-87"
        :disabled="codeSender.sending || codeSender.isExhausted"
        @click="sendCode"
      >
        <span v-if="codeSender.sending" class="loading loading-spinner loading-sm"></span>
        {{ codeSender.sending ? $t('auth.forgot.sending') : $t('auth.code.send') }}
      </button>
    </template>

    <template v-else>
      <VerificationCodeInput
        v-bind="field('verify_code')"
        required
        validator
        :sender="codeSender"
        :send-label="$t('auth.forgot.resend')"
        @send="sendCode"
      />
      <NewPasswordFields
        :field="field"
        :password="form.password"
        :placeholder="$t('auth.field.newPassword')"
        :confirm-placeholder="$t('auth.field.confirmNewPassword')"
      />
      <button
        class="btn btn-primary w-full mt-2 kawaru-text-87"
        :disabled="submitting"
        @click="submit"
      >
        <span v-if="submitting" class="loading loading-spinner loading-sm"></span>
        {{ submitting ? $t('auth.forgot.submitting') : $t('auth.forgot.submit') }}
      </button>
    </template>

    <div class="flex items-center justify-center gap-4 border-t border-base-200 pt-4">
      <button v-if="step === 'reset'" class="btn btn-ghost btn-sm kawaru-text-87" @click="step = 'email'">
        {{ $t('auth.forgot.changeEmail') }}
      </button>
      <router-link
        :to="{ path: '/login', query: $route.query }"
        class="link link-hover text-secondary kawaru-text-87 font-semibold"
      >
        {{ $t('auth.forgot.backToSignIn') }}
      </router-link>
    </div>
  </div>
</template>
