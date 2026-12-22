<script setup lang="ts">
import { computed, ref } from 'vue'
import UploadMetadataSelect from './UploadMetadataSelect.vue'
import IconSelect from '@/shared/components/IconSelect.vue'
import ConfirmDialog from '@/shared/components/ConfirmDialog.vue'
import SolventPicker from '@/features/upload/components/SolventPicker.vue'
import {
  isValidPixelSize,
  type UploadMetadataFormState,
} from '@/features/upload/composables/useUploadMetadataForm'
import { fillInstrumentDefaults } from '@/features/datasets/constants/instruments'
import { POLARITIES, SOLVENTS } from '@/features/datasets/constants/datasetMetadata'
import { getUploadFields } from '@/features/upload/utils/metadataFields'
import { vocabOptionMap } from '@/features/datasets/constants/vocabLabels'
import { t } from '@/i18n'

const props = defineProps<{
  parsingMetadata: boolean
  detectedSpectrumMode?: string
  detectedStorageMode?: string
}>()

const form = defineModel<UploadMetadataFormState>('form', { required: true })
const fields = computed(() => getUploadFields(form.value.ionisation_source))
type PixelKey = (typeof fields.value.pixels)[number]['key']
type Mode = (typeof fields.value.modes)[number]
const pixelErrors = ref<Partial<Record<PixelKey, boolean>>>({})

// 手动选择与文件识别结果不一致的模式时，先确认再写入表单。
const pendingMode = ref<{ field: Mode; value: string; detected: string } | null>(null)

function handleModeChange(field: Mode, value: string) {
  const detected =
    field.key === 'spectrum_mode' ? props.detectedSpectrumMode : props.detectedStorageMode
  if (detected && value && value !== detected) {
    pendingMode.value = { field, value, detected }
  } else {
    form.value[field.key] = value
  }
}

function confirmModeChange() {
  if (!pendingMode.value) return
  const { field, value } = pendingMode.value
  form.value[field.key] = value
  pendingMode.value = null
}

const modeMessage = computed(() => {
  if (!pendingMode.value) return ''
  const { field, value, detected } = pendingMode.value
  return t('upload.form.modeChangeMessage', {
    field:
      field.key === 'spectrum_mode'
        ? t('upload.form.spectrumModeLower')
        : t('upload.form.storageModeLower'),
    detected,
    value,
  })
})
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-col gap-4 pb-4">
      <div class="flex items-center gap-3">
        <input
          type="checkbox"
          id="is_public"
          v-model="form.is_public"
          class="checkbox checkbox-sm"
        />
        <label for="is_public" class="kawaru-text-112">{{ $t('upload.form.makePublic') }}</label>
      </div>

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

      <div class="flex flex-col">
        <label class="label"
          ><span class="label-text font-medium text-base-content kawaru-text-125"
            >{{ fields.polarity.label }} <span class="text-error">*</span></span
          ></label
        >
        <IconSelect
          v-model="form.polarity"
          :options="vocabOptionMap(POLARITIES)"
          :placeholder="$t('common.input.selectShort')"
          hide-label
        />
      </div>

      <p class="kawaru-text-81 text-base-content/60">{{ $t('common.meta.instrumentHint') }}</p>
      <UploadMetadataSelect
        v-for="field in fields.instruments"
        @change="field.key === 'instrument_model' && fillInstrumentDefaults(form, $event)"
        :key="field.key"
        v-model="form[field.key]"
        :field="field"
      />

      <div class="grid grid-cols-2 gap-3">
        <div v-for="field in fields.pixels" :key="field.key" class="flex flex-col">
          <label class="label font-medium text-base-content kawaru-text-125">
            {{ field.label }} <span class="text-error">*</span>
          </label>
          <input
            v-model="form[field.key]"
            type="text"
            inputmode="numeric"
            class="input input-bordered w-full kawaru-text-100"
            :class="{ 'input-error': pixelErrors[field.key] }"
            :aria-label="field.label"
            :placeholder="$t('common.input.example', { value: 50 })"
            @blur="pixelErrors[field.key] = !isValidPixelSize(form[field.key])"
          />
          <span v-if="pixelErrors[field.key]" class="kawaru-text-75 text-error mt-0.5">
            {{ $t('upload.form.pixelSizeError') }}
          </span>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-3">
        <div v-for="field in fields.modes" :key="field.key" class="flex flex-col">
          <label class="label font-medium text-base-content kawaru-text-125">
            {{ field.label }} <span class="text-error">*</span>
          </label>
          <IconSelect
            :model-value="
              pendingMode?.field.key === field.key ? pendingMode.value : form[field.key]
            "
            :label="field.label"
            :options="field.options"
            :placeholder="$t('common.input.selectShort')"
            hide-label
            @change="handleModeChange(field, $event)"
          />
        </div>
      </div>

      <div class="flex flex-col">
        <label class="label font-medium text-base-content kawaru-text-125">
          {{ fields.solvent.label }}
          <span v-if="fields.solvent.required" class="text-error">*</span>
        </label>
        <SolventPicker v-model="form.solvent" :solvent-options="SOLVENTS" />
      </div>

      <UploadMetadataSelect
        v-for="field in fields.matrices"
        :key="field.key"
        v-model="form[field.key]"
        :field="field"
      />

      <label class="label"
        ><span class="label-text font-medium text-base-content kawaru-text-125">{{
          $t('upload.form.detectorResolvingPower')
        }}</span></label
      >
      <div class="grid grid-cols-2 gap-3">
        <div class="flex flex-col">
          <label class="label"
            ><span class="label-text font-medium text-base-content kawaru-text-125"
              ><i>m/z</i></span
            ></label
          >
          <input
            v-model="form.mz"
            type="text"
            inputmode="numeric"
            class="input input-bordered w-full kawaru-text-100"
            :placeholder="$t('common.input.example', { value: 200 })"
          />
        </div>
        <div class="flex flex-col">
          <label class="label"
            ><span class="label-text font-medium text-base-content kawaru-text-125">{{
              $t('common.meta.resolvingPower')
            }}</span></label
          >
          <input
            v-model="form.resolving_power"
            type="text"
            inputmode="numeric"
            class="input input-bordered w-full kawaru-text-100"
            :placeholder="$t('common.input.example', { value: 140000 })"
          />
        </div>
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
    </div>

    <ConfirmDialog
      v-if="pendingMode"
      open
      :title="$t('upload.form.modeChangeTitle', { field: pendingMode.field.label })"
      :message="modeMessage"
      :confirm-label="$t('upload.form.modeChangeConfirm')"
      danger
      @confirm="confirmModeChange"
      @cancel="pendingMode = null"
    />
  </div>
</template>
