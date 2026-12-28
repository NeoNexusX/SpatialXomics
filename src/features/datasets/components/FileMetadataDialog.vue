<script setup lang="ts">
import { computed, nextTick, shallowRef, useId, useTemplateRef, watch } from 'vue'
import SolventPicker from '@/features/upload/components/SolventPicker.vue'
import { patchFileMetadata } from '../api/datasetApi'
import { useFileMetadataDraft } from '../composables/useFileMetadataDraft'
import {
  INSTRUMENT_FIELDS,
  MATRIX_FIELDS,
  PIXEL_FIELDS,
  POLARITY_FIELD,
  RESOLUTION_FIELDS,
  SAMPLE_FIELDS,
  withLabels,
} from '../constants/fileMetadataFields'
import { fillInstrumentDefaults } from '../constants/instruments'
import { vocabLabel } from '../constants/vocabLabels'
import { mapItemToDataset } from '../mappers/datasetMapper'
import type { File } from '../types/dataset'
import {
  findFileMetadataNumberAdjustments,
  readFileMetadataIssues,
  type FileMetadataDraft,
  type FileMetadataKey,
} from '../utils/fileMetadataPatch'
import { extractBackendError } from '@/shared/api/httpClient'
import FileName from '@/shared/components/FileName.vue'
import SelectWithOther from '@/shared/components/SelectWithOther.vue'
import { useToast } from '@/shared/composables/useToast'
import { httpStatus } from '@/shared/utils/httpStatus'
import { t } from '@/i18n'

const props = defineProps<{
  open: boolean
  dataset: File | null
  /** 管理员在公开列表里改别人的数据：显示提示 */
  asAdmin?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'saved', file: File): void
}>()

const { showToast } = useToast()

const acquisitionFields = computed(() =>
  withLabels([
    { ...POLARITY_FIELD, options: [...POLARITY_FIELD.options, 'Other'] },
    ...INSTRUMENT_FIELDS,
  ]),
)
const numberFields = computed(() => withLabels([...PIXEL_FIELDS, ...RESOLUTION_FIELDS]))
const sampleFields = computed(() => withLabels([...SAMPLE_FIELDS, ...MATRIX_FIELDS]))

const titleId = useId()
const fieldsElement = useTemplateRef<HTMLFieldSetElement>('fields')
const baseline = shallowRef<File | null>(null)
const saving = shallowRef(false)
const saveNotice = shallowRef('')
const editSession = shallowRef(0)
const {
  draft,
  inputRevision,
  fieldErrors,
  hasFieldErrors,
  patchPayload,
  changeCount,
  canReset,
  reset: resetDraft,
  rejectFields,
} = useFileMetadataDraft(baseline)

// 支持初次挂载即打开、延迟收到数据和切换文件；同一文件的背景刷新不覆盖草稿。
watch(
  [() => props.open, () => props.dataset?.publicId],
  ([open]) => {
    editSession.value++
    baseline.value = open && props.dataset ? { ...props.dataset } : null
    saveNotice.value = ''
  },
  { immediate: true },
)

function reset() {
  resetDraft()
  saveNotice.value = ''
}

/** 两组词表下拉共用的属性；长度由草稿校验，不让浏览器截断 */
function selectProps(field: {
  key: FileMetadataKey
  label: string
  options: readonly string[]
  groupOf?: (value: string) => string | undefined
}) {
  return {
    label: field.label,
    options: field.options,
    groupOf: field.groupOf,
    labelOf: vocabLabel,
    placeholder: t('datasets.metadata.notSpecified'),
    optional: true,
    maxLength: null,
    error: fieldErrors.value[field.key],
  }
}

async function handleSaveError(err: unknown, submitted: FileMetadataDraft) {
  if (httpStatus(err) === 403) {
    showToast(t('datasets.metadata.notOwner'), 'error')
    return
  }
  // 422 的 detail 是数组，能对上字段的就地显示
  const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
  const { fields, others } = readFileMetadataIssues(detail)
  const firstKey = rejectFields(fields, submitted)
  if (firstKey) {
    await nextTick()
    fieldsElement.value
      ?.querySelector<HTMLElement>(
        `[data-field="${firstKey}"] input:not(:disabled), [data-field="${firstKey}"] select`,
      )
      ?.focus()
    showToast(t('datasets.metadata.invalidFields'), 'error')
  }
  if (others.length) showToast(others.join('; '), 'error')
  else if (!firstKey) {
    showToast(extractBackendError(err, t('common.feedback.updateFailed')), 'error')
  }
}

async function save() {
  if (!baseline.value || !draft.value || saving.value || hasFieldErrors.value || !changeCount.value)
    return

  const session = editSession.value
  const submitted = { ...draft.value }
  const patch = patchPayload.value
  saveNotice.value = ''
  saving.value = true
  try {
    const saved = mapItemToDataset(await patchFileMetadata(baseline.value.publicId, patch))
    const adjustments = findFileMetadataNumberAdjustments(patch, saved)
    emit('saved', saved)
    if (adjustments.length) {
      const changes = adjustments
        .map(({ key, submitted, stored }) => {
          const label = numberFields.value.find((field) => field.key === key)!.label
          return `${label}: ${submitted} → ${stored}`
        })
        .join('; ')
      const message = t('datasets.metadata.savedWithAdjustments', { changes })
      showToast(message, 'warning')
      if (session === editSession.value) {
        baseline.value = saved
        saveNotice.value = message
      }
    } else {
      showToast(t('common.feedback.updated'), 'success')
      if (session === editSession.value) emit('close')
    }
  } catch (err) {
    saving.value = false // 先解锁输入框，422 处理才能聚焦出错字段
    if (session === editSession.value) await handleSaveError(err, submitted)
  } finally {
    saving.value = false
  }
}

function close() {
  if (!saving.value) emit('close')
}
</script>

<template>
  <dialog
    class="modal"
    :class="{ 'modal-open': open }"
    :aria-labelledby="titleId"
    :aria-busy="saving"
    aria-modal="true"
    @cancel.prevent="close"
    @keydown.esc.prevent="close"
  >
    <div class="modal-box w-11/12 max-w-2xl kawaru-text-100">
      <h3 :id="titleId" class="kawaru-text-112 font-bold text-base-content mb-1">
        {{ $t('datasets.metadata.title') }}
      </h3>
      <p class="kawaru-text-81 text-base-content/50 mb-4 wrap-anywhere">
        <FileName :name="dataset?.filename || dataset?.name || ''" />
      </p>

      <p
        v-if="asAdmin && dataset"
        class="alert alert-info alert-soft text-base-content kawaru-text-81 mb-3"
      >
        {{ $t('datasets.metadata.adminNotice', { user: dataset.submitter || '—' }) }}
      </p>
      <p v-if="hasFieldErrors" role="alert" class="text-error kawaru-text-81 mb-3">
        {{ $t('datasets.metadata.invalidFields') }}
      </p>
      <p v-if="saveNotice" role="alert" class="alert alert-warning kawaru-text-81 mb-3">
        {{ saveNotice }}
      </p>
      <fieldset
        v-if="draft"
        :key="inputRevision"
        ref="fields"
        :disabled="saving"
        class="max-h-[60vh] overflow-y-auto px-3 min-w-0"
      >
        <h4
          class="mt-3 mb-4 border-b border-base-content/10 pb-2 kawaru-text-100 text-base-content/60 font-medium"
        >
          {{ $t('upload.form.acquisitionInfo') }}
        </h4>
        <p class="kawaru-text-75 text-base-content/60 mb-2">{{ $t('common.meta.instrumentHint') }}</p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
          <SelectWithOther
            v-for="field in acquisitionFields"
            :key="field.key"
            v-model="draft[field.key]"
            v-bind="selectProps(field)"
            :data-field="field.key"
            class="min-w-0"
            @change="
              field.key === 'instrument_model' && draft && fillInstrumentDefaults(draft, $event)
            "
          />
        </div>
        <p class="kawaru-text-75 text-base-content/60 mt-4 mb-2">
          {{ $t('datasets.metadata.numberHint') }}
        </p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
          <label
            v-for="field in numberFields"
            :key="field.key"
            :data-field="field.key"
            class="flex flex-col gap-1 min-w-0"
          >
            <span class="kawaru-text-81 font-medium text-base-content/70">{{ field.label }}</span>
            <input
              v-model="draft[field.key]"
              type="text"
              inputmode="decimal"
              class="input input-bordered w-full kawaru-text-100"
              :class="{ 'input-error': fieldErrors[field.key] }"
              :aria-invalid="!!fieldErrors[field.key]"
              :aria-describedby="
                fieldErrors[field.key] ? `${titleId}-${field.key}-error` : undefined
              "
              :placeholder="$t('common.input.example', { value: field.example })"
            />
            <span
              v-if="fieldErrors[field.key]"
              :id="`${titleId}-${field.key}-error`"
              class="kawaru-text-75 text-error mt-0.5"
            >
              {{ fieldErrors[field.key] }}
            </span>
          </label>
        </div>

        <h4
          class="mt-6 mb-4 border-b border-base-content/10 pb-2 kawaru-text-100 text-base-content/60 font-medium"
        >
          {{ $t('upload.form.sampleMetadata') }}
        </h4>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
          <SelectWithOther
            v-for="field in sampleFields"
            :key="field.key"
            v-model="draft[field.key]"
            v-bind="selectProps(field)"
            :data-field="field.key"
            class="min-w-0"
          />
          <label
            class="flex flex-col gap-1 min-w-0 col-span-full"
            data-field="ethics_approval_number"
          >
            <span class="kawaru-text-81 font-medium text-base-content/70">{{
              $t('common.meta.ethicsApprovalNumber')
            }}</span>
            <input
              v-model="draft.ethics_approval_number"
              type="text"
              class="input input-bordered w-full kawaru-text-100"
              :class="{ 'input-error': fieldErrors.ethics_approval_number }"
              :aria-invalid="!!fieldErrors.ethics_approval_number"
              :placeholder="$t('datasets.metadata.notSpecified')"
            />
            <span
              v-if="fieldErrors.ethics_approval_number"
              class="kawaru-text-75 text-error mt-0.5"
            >
              {{ fieldErrors.ethics_approval_number }}
            </span>
          </label>
          <div class="flex flex-col gap-1 min-w-0 col-span-full" data-field="solvent">
            <span class="kawaru-text-81 font-medium text-base-content/70">{{
              $t('common.meta.solvent')
            }}</span>
            <SolventPicker v-model="draft.solvent" :max-length="null" />
            <span v-if="fieldErrors.solvent" class="kawaru-text-75 text-error mt-0.5">
              {{ fieldErrors.solvent }}
            </span>
          </div>
        </div>
      </fieldset>

      <div class="flex flex-col gap-2 mt-6 sm:flex-row sm:items-center">
        <div class="flex items-center justify-between gap-2 sm:mr-auto">
          <span role="status" class="kawaru-text-75 text-base-content/60">
            {{ $t('datasets.metadata.changedCount', { count: changeCount }) }}
          </span>
          <button
            class="btn btn-ghost btn-sm kawaru-text-75"
            :disabled="saving || !canReset"
            @click="reset"
          >
            {{ $t('common.action.reset') }}
          </button>
        </div>
        <div class="grid grid-cols-[1fr_1.5fr] gap-2 sm:flex">
          <button
            class="btn min-w-0 whitespace-normal px-3 kawaru-text-87"
            :disabled="saving"
            @click="close"
          >
            {{ saveNotice && !canReset ? $t('common.action.close') : $t('common.action.cancel') }}
          </button>
          <button
            class="btn btn-primary min-w-0 whitespace-normal px-3 kawaru-text-87"
            :disabled="saving || !changeCount || hasFieldErrors"
            @click="save"
          >
            <span v-if="saving" class="loading loading-spinner loading-sm"></span>
            {{ $t('common.action.saveChanges') }}
          </button>
        </div>
      </div>
    </div>
    <form method="dialog" class="modal-backdrop" @click.prevent="close">
      <button>{{ $t('common.action.close') }}</button>
    </form>
  </dialog>
</template>
