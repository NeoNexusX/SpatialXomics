<template>
  <!-- 标签 95 档、控件文字 87 档、图标 kawaru-field-icon，外层不设基准字号。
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
        class="kawaru-field-icon mr-2 ml-2 flex-shrink-0"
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
import { computed, type PropType } from 'vue'
import type { IconType } from './svgIcons'

const emit = defineEmits<{
  (e: 'update:modelValue', value: string | number): void
  (e: 'blur', ev: Event): void
  (e: 'focus', ev: Event): void
}>()

const props = defineProps({
  label: { type: String, default: '' },
  modelValue: { type: [String, Number], default: '' },
  type: { type: String, default: 'text' },
  iconType: { type: String as PropType<IconType>, default: undefined },
  readonly: { type: Boolean, default: false },
  required: { type: Boolean, default: false },
  placeholder: { type: String, default: '' },
  pattern: { type: String, default: '.*' },
  error: { type: String, default: '' },
  validator: { type: Boolean, default: false },
  autocomplete: { type: String, default: undefined },
})

const value = computed({
  get: () => props.modelValue,
  set: (val) => emit('update:modelValue', val),
})
</script>
