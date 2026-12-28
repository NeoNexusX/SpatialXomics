<script setup lang="ts">
/** 列表取数失败的提示条：哪份数据没加载出来、原因，以及重试 */
defineProps<{ target: string; message?: string }>()
defineEmits<{ (e: 'retry'): void }>()
</script>

<template>
  <div class="alert alert-error alert-soft rounded-2xl shadow-sm border border-error/20">
    <SvgIcon type="error" class="size-[1.2em] shrink-0 kawaru-text-100" />
    <div class="flex-1">
      <h3 class="kawaru-text-100 font-bold">{{ $t('common.feedback.loadFailed', { target }) }}</h3>
      <div v-if="message" class="kawaru-text-87 opacity-80">{{ message }}</div>
    </div>
    <button class="btn btn-sm btn-ghost kawaru-text-75" @click="$emit('retry')">
      {{ $t('common.action.retry') }}
    </button>
  </div>
</template>
