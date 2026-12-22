<template>
  <IconSelect
    :model-value="isOther ? 'Other' : modelValue"
    :options="selectOptions"
    :placeholder="placeholder"
    :placeholder-selectable="placeholderSelectable"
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
    <div v-if="isOther" class="mt-1">
      <input
        :value="otherText"
        @input="onOtherInput"
        @compositionend="onOtherInput"
        @blur="onOtherBlur"
        class="input input-bordered input-md w-full kawaru-text-87"
        :class="{ 'input-error': error || otherError }"
        :placeholder="otherPlaceholder"
        :maxlength="customInputMode === 'verbatim' ? undefined : maxLength"
        :aria-label="label || undefined"
        :aria-invalid="!!(error || otherError)"
      />
      <!-- 父级传了 error 时以父级为准，同一个问题不提示两遍 -->
      <span v-if="otherError && !error" class="kawaru-text-87 text-error mt-1 block">{{ otherError }}</span>
    </div>
  </IconSelect>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { t } from '@/i18n'
import IconSelect from '@/shared/components/IconSelect.vue'
import {
  englishOnlyError,
  normalizeOtherInput,
  toAsciiEquivalents,
  validateOtherInput,
} from '@/shared/utils/normalizeOtherInput'

const props = defineProps<{
  modelValue: string
  options: readonly string[]
  /**
   * 选项的显示文字（如词表译文）。只影响显示：v-model 收发的始终是 options 里的原值，
   * 提交给后端的仍是英文。缺省时原样显示选项值。
   */
  labelOf?: (value: string) => string
  placeholder?: string
  placeholderSelectable?: boolean
  otherPlaceholder?: string
  iconType?: string
  label?: string
  hideLabel?: boolean
  error?: string
  validator?: boolean
  required?: boolean
  /** 自由输入的最大长度；默认沿用注册/上传表单的 50，编辑弹窗传 128 以对齐后端 */
  maxLength?: number
  /** verbatim：元信息编辑保留空格原样、清空时发 ''，长度交由父表单校验。两种模式都只收英文。 */
  customInputMode?: 'normalized' | 'verbatim'
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void
  (e: 'change', v: string): void
  (e: 'focus'): void
  (e: 'blur'): void
}>()

const selectOptions = computed(() =>
  props.labelOf
    ? Object.fromEntries(props.options.map((v) => [props.labelOf!(v), v]))
    : props.options,
)

const maxLength = computed(() => props.maxLength ?? 50)

const isOther = ref(false)
/** 与输入框内容保持一致；提交值由它派生，重绘时才不会吞掉用户刚敲的空格 */
const otherText = ref('')
const otherError = ref('')

function valueOf(text: string): string {
  return props.customInputMode === 'verbatim' ? text : normalizeOtherInput(text)
}

watch(
  () => props.modelValue,
  (val) => {
    // 跳过本控件刚发出的值（含清空时的 ''），输入框保持原样
    if (isOther.value && val === valueOf(otherText.value)) return
    if (val === 'Other') {
      isOther.value = true
      otherText.value = ''
      otherError.value = ''
    } else if (val === '' || props.options.includes(val)) {
      isOther.value = false
      otherText.value = ''
      otherError.value = ''
    } else {
      // User-typed value (not "Other" but also not in options)
      isOther.value = true
      otherText.value = val
    }
  },
  { immediate: true },
)

function onSelectChange(value: string) {
  otherText.value = ''
  otherError.value = ''
  isOther.value = value === 'Other'
  emit('update:modelValue', props.customInputMode === 'verbatim' && isOther.value ? '' : value)
}

/** 把能对应的字符就地换成 ASCII，光标留在原处 */
function replaceInPlace(input: HTMLInputElement): string {
  const raw = input.value
  const text = toAsciiEquivalents(raw)
  if (text !== raw) {
    const caret = toAsciiEquivalents(raw.slice(0, input.selectionStart ?? raw.length)).length
    input.value = text
    input.setSelectionRange(caret, caret)
  }
  return text
}

function onOtherInput(e: Event) {
  const input = e.target as HTMLInputElement
  // 输入法组字时改写输入框会打断输入法：只同步原文，选字上屏（compositionend）后再处理
  if ((e as InputEvent).isComposing) {
    otherText.value = input.value
    return
  }
  const text = replaceInPlace(input)
  otherText.value = text
  otherError.value = englishOnlyError(text)
  emit('update:modelValue', valueOf(text))
}

function onOtherBlur() {
  if (props.customInputMode === 'verbatim') {
    emit('blur')
    return
  }
  if (!otherText.value.trim()) {
    otherError.value = t('common.input.otherRequired')
    return
  }

  const value = normalizeOtherInput(otherText.value)
  otherText.value = value
  otherError.value = validateOtherInput(value, maxLength.value)
  emit('update:modelValue', value)
}
</script>
