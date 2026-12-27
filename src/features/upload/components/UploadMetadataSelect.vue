<script setup lang="ts">
import UploadField from './UploadField.vue'
import { vocabLabel } from '@/features/datasets/constants/vocabLabels'
import { customTextError } from '@/features/datasets/utils/fileMetadataPatch'
import SelectWithOther from '@/shared/components/SelectWithOther.vue'

defineProps<{
  field: {
    key: string
    label: string
    options: readonly string[]
    groupOf?: (value: string) => string | undefined
    required: boolean
  }
}>()
defineEmits<{ change: [value: string] }>()
const value = defineModel<string>({ required: true })
</script>

<template>
  <UploadField :label="field.label" :required="field.required">
    <SelectWithOther
      v-model="value"
      :label="field.label"
      hide-label
      :options="field.options"
      :group-of="field.groupOf"
      :label-of="vocabLabel"
      :optional="!field.required"
      :error="customTextError(field.key, value)"
      @change="$emit('change', $event)"
    />
  </UploadField>
</template>
