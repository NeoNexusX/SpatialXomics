<script setup lang="ts">
import IconInput from '@/shared/components/IconInput.vue'
import type { EmailCodeSender } from '@/shared/composables/useSendEmailCode'

/** 邮箱验证码输入框和发送按钮；v-model、校验等属性原样传给输入框 */
defineOptions({ inheritAttrs: false })
defineProps<{ sender: EmailCodeSender; sendLabel?: string }>()

const emit = defineEmits<{
  (e: 'send'): void
}>()
</script>

<template>
  <div class="flex flex-col sm:flex-row w-full gap-3 items-start">
    <IconInput
      v-bind="$attrs"
      class="w-full flex-grow"
      icon-type="verify_code"
      :placeholder="$t('auth.field.verificationCode')"
    />
    <button
      type="button"
      class="btn btn-neutral w-full sm:w-auto sm:min-w-[100px] kawaru-text-87"
      :disabled="sender.sending || sender.isCounting || sender.isExhausted"
      :title="sender.isExhausted ? $t('auth.code.tooManyRequests') : undefined"
      @click="emit('send')"
    >
      <span v-if="sender.sending" class="loading loading-spinner loading-xs"></span>
      <span v-else-if="sender.isCounting" class="font-mono">{{
        $t('auth.code.countdown', { seconds: sender.secondsLeft })
      }}</span>
      <template v-else-if="sender.isExhausted">{{ $t('auth.code.limitReached') }}</template>
      <template v-else>{{ sendLabel ?? $t('auth.code.send') }}</template>
    </button>
  </div>
</template>
