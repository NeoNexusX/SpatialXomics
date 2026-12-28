<script setup lang="ts">
import MzText from '@/shared/components/MzText.vue'

/** 上传表单的一格：标签（必填带星号）、控件和错误提示 */
defineProps<{ label: string; required?: boolean; error?: string }>()
</script>

<template>
  <div class="flex flex-col">
    <label class="label font-medium text-base-content kawaru-text-125">
      <MzText :text="label" /> <span v-if="required" class="text-error">*</span>
    </label>
    <slot></slot>
    <span v-if="error" class="kawaru-text-75 text-error mt-0.5">{{ error }}</span>
  </div>
</template>
