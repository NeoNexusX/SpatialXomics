<template>
  <IconSelect
    :model-value="draft !== null ? 'Other' : modelValue"
    :options="options"
    :label-of="labelOf"
    :group-of="groupOf"
    :placeholder="placeholder"
    :placeholder-selectable="optional"
    :icon-type="iconType"
    :label="label"
    :hide-label="hideLabel"
    :error="error"
    :validator="validator"
    :required="required"
    @update:model-value="onSelectChange"
    @change="$emit('change', $event)"
    @focus="$emit('focus')"
    @blur="$emit('blur')"
  >
    <div v-if="draft !== null" class="mt-1">
      <input
        v-model="otherText"
        @blur="onOtherBlur"
        class="input input-bordered input-md w-full kawaru-text-87"
        :class="{ 'input-error': error || otherError }"
        :placeholder="otherPlaceholder ?? $t('common.input.specifyOther')"
        :maxlength="maxLength ?? undefined"
        :aria-label="label || undefined"
        :aria-invalid="!!(error || otherError)"
      />
      <!-- 父级传了 error 时以父级为准，同一个问题不提示两遍 -->
      <span v-if="otherError && !error" class="kawaru-text-87 text-error mt-1 block">{{
        otherError
      }}</span>
    </div>
  </IconSelect>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { t } from '@/i18n'
import IconSelect from '@/shared/components/IconSelect.vue'
import type { IconType } from '@/shared/components/svgIcons'
import { englishOnlyError, normalizeOtherInput } from '@/shared/utils/normalizeOtherInput'

const props = withDefaults(
  defineProps<{
    modelValue: string
    options: readonly string[]
    groupOf?: (value: string) => string | undefined
    /** 选项的显示文字（如词表译文），只影响显示，v-model 收发的始终是原值 */
    labelOf?: (value: string) => string
    placeholder?: string
    /** 自填框的提示，缺省为「请填写具体内容」 */
    otherPlaceholder?: string
    iconType?: IconType
    label?: string
    hideLabel?: boolean
    error?: string
    validator?: boolean
    required?: boolean
    /** null 表示交给父表单校验长度，避免浏览器截断输入。 */
    maxLength?: number | null
    /** 可以不填：占位项能选回，自填框留空时存空串 */
    optional?: boolean
  }>(),
  { maxLength: 50 },
)

const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void
  (e: 'change', v: string): void
  (e: 'focus'): void
  (e: 'blur'): void
}>()

// null 表示选了词表项，空串表示已打开自填框但尚未输入。
const draft = ref<string | null>(null)
const otherError = ref('')

watch(
  () => props.modelValue,
  (value) => {
    // 父组件回写规范化后的值时，保留正在输入的原文和光标。
    if (draft.value !== null && value === normalizeOtherInput(draft.value)) return
    otherError.value = ''
    if (value === 'Other') draft.value = ''
    else if (!value || props.options.includes(value)) draft.value = null
    else draft.value = value
  },
  { immediate: true },
)

function onSelectChange(value: string) {
  draft.value = value === 'Other' ? '' : null
  otherError.value = ''
  emit('update:modelValue', props.optional && value === 'Other' ? '' : value)
}

// v-model 在输入法选字结束后才写入。
const otherText = computed({
  get: () => draft.value ?? '',
  set(raw: string) {
    draft.value = raw
    const value = normalizeOtherInput(raw)
    otherError.value = englishOnlyError(value)
    emit('update:modelValue', value)
  },
})

function onOtherBlur() {
  draft.value = normalizeOtherInput(otherText.value)
  if (!props.optional && !draft.value) otherError.value = t('common.input.otherRequired')
  emit('blur')
}
</script>
