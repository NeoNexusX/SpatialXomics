<script setup lang="ts">
import { computed, ref } from 'vue'
import SolventPicker from './SolventPicker.vue'
import UploadField from './UploadField.vue'
import UploadMetadataSelect from './UploadMetadataSelect.vue'
import {
  isValidPixelSize,
  type DetectedModes,
  type UploadMetadataFormState,
} from '../composables/useUploadMetadataForm'
import { getUploadFields } from '../utils/metadataFields'
import { fillInstrumentDefaults } from '@/features/datasets/constants/instruments'
import { vocabLabel } from '@/features/datasets/constants/vocabLabels'
import { textLengthError } from '@/features/datasets/utils/fileMetadataPatch'
import ConfirmDialog from '@/shared/components/ConfirmDialog.vue'
import IconSelect from '@/shared/components/IconSelect.vue'

const props = defineProps<{
  parsingMetadata: boolean
  detectedModes: DetectedModes
}>()

const form = defineModel<UploadMetadataFormState>('form', { required: true })
const fields = computed(() => getUploadFields(form.value.ionisation_source, form.value.organism))
type PixelKey = (typeof fields.value.pixels)[number]['key']
type Mode = (typeof fields.value.modes)[number]
const pixelErrors = ref<Partial<Record<PixelKey, boolean>>>({})
const ethicsError = computed(() => textLengthError(form.value.ethics_approval_number))

/** 手动选的模式和文件识别结果不一致，等用户确认 */
const pendingMode = ref<{ field: Mode; value: string; detected: string } | null>(null)

function handleModeChange(field: Mode, value: string) {
  const detected = props.detectedModes[field.key]
  if (detected && value && value !== detected) pendingMode.value = { field, value, detected }
  else form.value[field.key] = value
}

function confirmModeChange() {
  if (!pendingMode.value) return
  const { field, value } = pendingMode.value
  form.value[field.key] = value
  pendingMode.value = null
}
</script>

<template>
  <div class="flex flex-col gap-4 pb-4">
    <label class="flex items-center gap-3 kawaru-text-112">
      <input v-model="form.is_public" type="checkbox" class="checkbox checkbox-sm" />
      {{ $t('upload.form.makePublic') }}
    </label>
    <p v-if="!form.is_public" class="kawaru-text-87 text-base-content/75">
      {{ $t('common.feedback.privateDatasetAccess') }}
    </p>

    <div class="divider kawaru-text-112 text-base-content/50">
      {{ $t('upload.form.acquisitionInfo') }}
    </div>

    <div
      v-if="parsingMetadata"
      class="flex items-center gap-2 kawaru-text-112 text-base-content/60 bg-base-200/50 rounded-lg px-3 py-2 mb-2"
    >
      <span class="loading loading-spinner loading-xs"></span>
      <span>{{ $t('upload.form.readingMetadata') }}</span>
    </div>

    <UploadField :label="fields.polarity.label" :required="fields.polarity.required">
      <IconSelect
        v-model="form.polarity"
        :label="fields.polarity.label"
        hide-label
        :options="fields.polarity.options"
        :label-of="vocabLabel"
      />
    </UploadField>

    <p class="kawaru-text-81 text-base-content/60">{{ $t('common.meta.instrumentHint') }}</p>
    <UploadMetadataSelect
      v-for="field in fields.instruments"
      :key="field.key"
      v-model="form[field.key]"
      :field="field"
      @change="field.key === 'instrument_model' && fillInstrumentDefaults(form, $event)"
    />

    <div class="grid grid-cols-2 gap-3">
      <UploadField
        v-for="field in fields.pixels"
        :key="field.key"
        :label="field.label"
        :required="field.required"
        :error="pixelErrors[field.key] ? $t('upload.form.pixelSizeError') : ''"
      >
        <input
          v-model="form[field.key]"
          type="text"
          inputmode="numeric"
          class="input input-bordered w-full kawaru-text-100"
          :class="{ 'input-error': pixelErrors[field.key] }"
          :aria-label="field.label"
          :placeholder="$t('common.input.example', { value: field.example })"
          @blur="pixelErrors[field.key] = !isValidPixelSize(form[field.key])"
        />
      </UploadField>
    </div>

    <div class="grid grid-cols-2 gap-3">
      <UploadField
        v-for="field in fields.modes"
        :key="field.key"
        :label="field.label"
        :required="field.required"
      >
        <IconSelect
          :model-value="pendingMode?.field.key === field.key ? pendingMode.value : form[field.key]"
          :label="field.label"
          hide-label
          :options="field.options"
          @change="handleModeChange(field, $event)"
        />
      </UploadField>
    </div>

    <UploadField :label="fields.solvent.label" :required="fields.solvent.required">
      <SolventPicker v-model="form.solvent" />
    </UploadField>

    <UploadMetadataSelect
      v-for="field in fields.matrices"
      :key="field.key"
      v-model="form[field.key]"
      :field="field"
    />

    <span class="label font-medium text-base-content kawaru-text-125">
      {{ $t('upload.form.detectorResolvingPower') }}
    </span>
    <div class="grid grid-cols-2 gap-3">
      <UploadField v-for="field in fields.resolution" :key="field.key" :label="field.label">
        <input
          v-model="form[field.key]"
          type="text"
          inputmode="decimal"
          class="input input-bordered w-full kawaru-text-100"
          :aria-label="field.label"
          :placeholder="$t('common.input.example', { value: field.example })"
        />
      </UploadField>
    </div>

    <div class="divider kawaru-text-112 text-base-content/50">
      {{ $t('upload.form.sampleMetadata') }}
    </div>

    <UploadMetadataSelect
      v-for="field in fields.samples"
      :key="field.key"
      v-model="form[field.key]"
      :field="field"
    />

    <UploadField
      :label="fields.ethics.label"
      :required="fields.ethics.required"
      :error="ethicsError"
    >
      <input
        v-model="form.ethics_approval_number"
        type="text"
        class="input input-bordered w-full kawaru-text-100"
        :class="{ 'input-error': ethicsError }"
        :aria-label="fields.ethics.label"
        :placeholder="$t('common.input.example', { value: 'KY-2026-001' })"
      />
      <span v-if="fields.ethics.required" class="kawaru-text-81 text-base-content/60 mt-1">
        {{ $t('upload.form.ethicsHint') }}
      </span>
    </UploadField>

    <ConfirmDialog
      v-if="pendingMode"
      open
      :title="$t('upload.form.modeChangeTitle', { field: pendingMode.field.label })"
      :message="
        $t('upload.form.modeChangeMessage', {
          field: pendingMode.field.label.toLowerCase(),
          detected: pendingMode.detected,
          value: pendingMode.value,
        })
      "
      :confirm-label="$t('upload.form.modeChangeConfirm')"
      danger
      @confirm="confirmModeChange"
      @cancel="pendingMode = null"
    />
  </div>
</template>
