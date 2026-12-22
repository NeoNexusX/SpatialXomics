<script setup lang="ts">
import { vocabLabel } from '@/features/datasets/constants/vocabLabels'
import SelectWithOther from '@/shared/components/SelectWithOther.vue'

defineProps<{
  field: {
    groupOf?: (value: string) => string | undefined
    label: string
    options: readonly string[]
    required: boolean
  }
}>()
defineEmits<{ change: [value: string] }>()
const value = defineModel<string>({ required: true })
</script>

<template>
  <div class="flex flex-col">
    <label class="label font-medium text-base-content kawaru-text-125">
      {{ field.label }} <span v-if="field.required" class="text-error">*</span>
    </label>
    <SelectWithOther
      v-model="value"
      :options="field.options"
      :group-of="field.groupOf"
      :placeholder-selectable="!field.required"
      @change="$emit('change', $event)"
      :allow-empty="!field.required"
      :label="field.label"
      hide-label
      :label-of="vocabLabel"
      :placeholder="$t('common.input.selectShort')"
      :other-placeholder="$t('common.input.specifyOther')"
    />
  </div>
</template>
