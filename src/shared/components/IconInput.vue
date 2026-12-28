<template>
  <!-- 标签 95 档、控件文字 87 档，外层不设基准字号。
       内层 .input 必须显式挂档位——daisyUI 给它写死了 .875rem。 -->
  <div class="form-control">
    <template v-if="label">
      <label class="label">
        <span class="label-text kawaru-text-95 font-semibold" :class="{ 'opacity-50': readonly }">
          {{ label }}
        </span>
      </label>
    </template>

    <label class="input w-full flex items-center gap-2 kawaru-text-87" :class="{ validator: validator, 'bg-base-200': readonly }">
      <SvgIcon
        v-if="iconType"
        :type="iconType"
        class="mr-2 ml-2 flex-shrink-0"
        aria-hidden="true"
      />
      <input
        v-model="value"
        class="flex-1 bg-transparent outline-none h-full py-2 kawaru-text-87 min-w-0"
        :class="{ truncate: readonly }"
        :type="type"
        :readonly="readonly"
        :required="required"
        :placeholder="placeholder"
        :pattern="pattern"
        maxlength="100"
        :aria-label="label || placeholder || undefined"
        :title="readonly ? String(modelValue) : undefined"
        :autocomplete="autocomplete"
        @focus="emit('focus', $event)"
        @blur="emit('blur', $event)"
      />
    </label>

    <span v-if="error" class="label kawaru-text-87 text-error whitespace-pre-line pt-1 block">{{ error }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { IconType } from './svgIcons'

const emit = defineEmits<{
  (e: 'update:modelValue', value: string | number): void
  (e: 'blur', ev: Event): void
  (e: 'focus', ev: Event): void
}>()

const props = withDefaults(
  defineProps<{
    modelValue?: string | number
    label?: string
    type?: string
    iconType?: IconType
    readonly?: boolean
    required?: boolean
    placeholder?: string
    pattern?: string
    error?: string
    validator?: boolean
    autocomplete?: string
  }>(),
  { modelValue: '', type: 'text' },
)

const value = computed({
  get: () => props.modelValue,
  set: (val) => emit('update:modelValue', val),
})
</script>
