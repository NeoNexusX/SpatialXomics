import { ref } from 'vue'
import { ANALYZERS, ION_SOURCES } from '@/features/datasets/constants/datasetMetadata'
import { getUploadFields } from '@/features/upload/utils/metadataFields'
import type { ImzMLMSSettings } from '@/features/upload/utils/imzmlParser'
import { englishOnlyError } from '@/shared/utils/normalizeOtherInput'
import { t } from '@/i18n'

function createForm() {
  return {
    experiment_type: 'imzML',
    polarity: '',
    ionisation_source: '',
    instrument_model: '',
    analyzer: '',
    pixel_size_horizontal: '',
    pixel_size_vertical: '',
    resolving_power: '',
    organism: '',
    organism_part: '',
    condition: '',
    sample_growth_conditions: '',
    sample_stabilization: '',
    tissue_modification: '',
    maldi_matrix: '',
    maldi_matrix_application: '',
    solvent: '',
    spectrum_mode: '',
    storage_mode: '',
    mz: '',
    is_public: true,
  }
}

export type UploadMetadataFormState = ReturnType<typeof createForm>

/**
 * Pixel-size rule shared by the blur check in UploadMetadataForm.vue and the
 * submit check in validateMetadata below: empty passes (required-ness is
 * reported separately), otherwise the value must be an integer in [1, 200].
 */
export function isValidPixelSize(value: string): boolean {
  if (!value) return true
  const num = Number(value)
  return Number.isInteger(num) && num >= 1 && num <= 200
}

export function useUploadMetadataForm() {
  // State
  const form = ref(createForm())
  // 自动从 imzML 识别出的值,用于用户手动修改时的二次确认
  const detectedSpectrumMode = ref('')
  const detectedStorageMode = ref('')

  // Methods
  const resetForm = () => {
    form.value = createForm()
    detectedSpectrumMode.value = ''
    detectedStorageMode.value = ''
  }

  const resetParsedFields = () => {
    form.value.polarity = ''
    form.value.ionisation_source = ''
    form.value.instrument_model = ''
    form.value.analyzer = ''
    form.value.pixel_size_horizontal = ''
    form.value.pixel_size_vertical = ''
    // spectrum/storage mode 同属 imzML 解析字段：换文件时若新文件缺这些
    // cvParam，applyParsedSettings 的 if 不触发，不清空会把上一个文件的
    // 值悄悄带给下一个文件（必填校验还拦不住）。
    form.value.spectrum_mode = ''
    form.value.storage_mode = ''
    detectedSpectrumMode.value = ''
    detectedStorageMode.value = ''
  }

  const applyParsedSettings = (settings: ImzMLMSSettings) => {
    if (settings.polarity) {
      form.value.polarity = settings.polarity === 'negative' ? 'Negative' : 'Positive'
    }
    // 用户可能在解析完成前已选择型号或手工修改采集参数。
    if (!form.value.instrument_model && settings.instrumentModel)
      form.value.instrument_model = settings.instrumentModel
    if (
      !form.value.ionisation_source &&
      settings.ionSource &&
      (ION_SOURCES as readonly string[]).includes(settings.ionSource)
    ) {
      form.value.ionisation_source = settings.ionSource
    }
    if (
      !form.value.analyzer &&
      settings.analyzer &&
      (ANALYZERS as readonly string[]).includes(settings.analyzer)
    ) {
      form.value.analyzer = settings.analyzer
    }
    if (settings.pixelSizeX != null) {
      form.value.pixel_size_horizontal = String(settings.pixelSizeX)
    }
    if (settings.pixelSizeY != null) {
      form.value.pixel_size_vertical = String(settings.pixelSizeY)
    }
    if (settings.spectrum_mode) {
      form.value.spectrum_mode = settings.spectrum_mode
      detectedSpectrumMode.value = settings.spectrum_mode
    }
    if (settings.storage_mode) {
      form.value.storage_mode = settings.storage_mode
      detectedStorageMode.value = settings.storage_mode
    }
  }

  const validateMetadata = () => {
    const data = form.value
    const fields = getUploadFields(data.ionisation_source)
    const inputs = [
      fields.polarity,
      ...fields.instruments,
      ...fields.pixels,
      ...fields.samples,
      ...fields.modes,
      fields.solvent,
      ...fields.matrices,
    ]

    for (const { key, label, required } of inputs) {
      const value = data[key].trim()
      if (required && !value) return t('upload.validation.required', { field: label })
      if (value === 'Other') return t('upload.validation.specifyCustom', { field: label })
    }

    for (const { key, label } of inputs) {
      const error = englishOnlyError(data[key])
      if (error) return t('upload.validation.fieldError', { field: label, error })
    }

    for (const { key, label } of fields.pixels) {
      if (!isValidPixelSize(data[key])) return t('upload.validation.pixelRange', { field: label })
    }
    return ''
  }

  const buildMetadataPayload = () => {
    const { pixel_size_horizontal, pixel_size_vertical, resolving_power, mz, ...fields } =
      form.value
    const payload: Record<string, string | number | boolean> = {
      ...fields,
      pixel_size_horizontal: Number(pixel_size_horizontal),
      pixel_size_vertical: Number(pixel_size_vertical),
    }
    if (resolving_power && Number.isFinite(Number(resolving_power))) {
      payload.resolving_power = Number(resolving_power)
    }
    if (mz && Number.isFinite(Number(mz))) payload.mz = Number(mz)
    return payload
  }

  return {
    form,
    detectedSpectrumMode,
    detectedStorageMode,
    resetForm,
    resetParsedFields,
    applyParsedSettings,
    validateMetadata,
    buildMetadataPayload,
  }
}
