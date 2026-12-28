<template>
  <dialog class="modal" :class="{ 'modal-open': open }">
    <!-- 弹窗可能脱离文档流，三处字号都显式挂档位，不靠继承 -->
    <div class="modal-box">
      <h3 class="kawaru-text-112 font-bold">{{ title }}</h3>
      <div class="py-4 kawaru-text-100">
        <slot>{{ message }}</slot>
      </div>
      <div class="modal-action">
        <button class="btn kawaru-text-87" :disabled="loading" @click="cancel">
          {{ cancelLabel ?? $t('common.action.cancel') }}
        </button>
        <button
          v-if="!hideConfirm"
          :class="['btn kawaru-text-87', danger ? 'btn-error text-white' : 'btn-primary']"
          @click="$emit('confirm')"
          :disabled="loading"
        >
          <span v-if="loading" class="loading loading-spinner loading-sm"></span>
          {{ confirmLabel ?? $t('common.action.confirm') }}
        </button>
      </div>
    </div>
    <form method="dialog" class="modal-backdrop" @click="cancel">
      <button>{{ $t('common.action.close') }}</button>
    </form>
  </dialog>
</template>

<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    open: boolean
    title: string
    message?: string
    confirmLabel?: string
    cancelLabel?: string
    danger?: boolean
    loading?: boolean
    hideConfirm?: boolean
  }>(),
  {
    message: '',
    // 缺省时模板里取当前语言的「确认」；withDefaults 在模块求值时就定死，不能在这里调 t()
    confirmLabel: undefined,
    danger: false,
    loading: false,
    hideConfirm: false,
  },
)

const emit = defineEmits<{
  (e: 'confirm'): void
  (e: 'cancel'): void
}>()

/** 处理中不能取消，点背景也一样 */
function cancel() {
  if (!props.loading) emit('cancel')
}
</script>
