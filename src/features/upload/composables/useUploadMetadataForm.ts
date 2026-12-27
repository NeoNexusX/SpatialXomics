import { ref } from 'vue'
import { getUploadFields } from '@/features/upload/utils/metadataFields'
import type { ImzMLMSSettings } from '@/features/upload/utils/imzmlParser'
import { customTextError, textLengthError } from '@/features/datasets/utils/fileMetadataPatch'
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
    ethics_approval_number: '',
    spectrum_mode: '',
    storage_mode: '',
    mz: '',
    is_public: true,
  }
}

export type UploadMetadataFormState = ReturnType<typeof createForm>

/** 从 imzML 识别出的模式，用户改成别的值时要再确认一次；没识别出为空串 */
export type DetectedModes = Pick<UploadMetadataFormState, 'spectrum_mode' | 'storage_mode'>
const noModes = (): DetectedModes => ({ spectrum_mode: '', storage_mode: '' })

/** 由 imzML 填写的字段。换文件时清空，否则新文件缺的参数会沿用上一个文件的值 */
const PARSED_FIELDS = [
  'polarity',
  'ionisation_source',
  'instrument_model',
  'analyzer',
  'pixel_size_horizontal',
  'pixel_size_vertical',
  'spectrum_mode',
  'storage_mode',
] as const

/** 1 到 200 的整数；空值另由必填检查负责 */
export function isValidPixelSize(value: string): boolean {
  if (!value) return true
  const num = Number(value)
  return Number.isInteger(num) && num >= 1 && num <= 200
}

export function useUploadMetadataForm() {
  const form = ref(createForm())
  const detectedModes = ref(noModes())

  const resetForm = () => {
    form.value = createForm()
    detectedModes.value = noModes()
  }

  const resetParsedFields = () => {
    for (const key of PARSED_FIELDS) form.value[key] = ''
    detectedModes.value = noModes()
  }

  const applyParsedSettings = (settings: ImzMLMSSettings) => {
    const data = form.value
    // 解析完成前用户可能已经选了型号或采集参数，不覆盖
    data.instrument_model ||= settings.instrumentModel ?? ''
    data.ionisation_source ||= settings.ionSource ?? ''
    data.analyzer ||= settings.analyzer ?? ''
    if (settings.polarity) {
      data.polarity = settings.polarity === 'negative' ? 'Negative' : 'Positive'
    }
    if (settings.pixelSizeX != null) data.pixel_size_horizontal = String(settings.pixelSizeX)
    if (settings.pixelSizeY != null) data.pixel_size_vertical = String(settings.pixelSizeY)
    for (const key of ['spectrum_mode', 'storage_mode'] as const) {
      const mode = settings[key]
      if (mode) data[key] = detectedModes.value[key] = mode
    }
  }

  const validateMetadata = () => {
    const data = form.value
    const fields = getUploadFields(data.ionisation_source, data.organism)
    const inputs = [
      fields.polarity,
      ...fields.instruments,
      ...fields.pixels,
      ...fields.samples,
      ...fields.modes,
      fields.solvent,
      ...fields.matrices,
    ]

    // 审批号照批件填写，可以含中文，不进下面的英文检查
    for (const { key, label, required } of [...inputs, fields.ethics]) {
      const value = data[key].trim()
      if (required && !value) return t('upload.validation.required', { field: label })
      if (value === 'Other') return t('upload.validation.specifyCustom', { field: label })
    }

    for (const { key, label } of inputs) {
      const error = customTextError(key, data[key])
      if (error) return t('upload.validation.fieldError', { field: label, error })
    }
    const ethicsError = textLengthError(data.ethics_approval_number)
    if (ethicsError) {
      return t('upload.validation.fieldError', { field: fields.ethics.label, error: ethicsError })
    }

    for (const { key, label } of fields.pixels) {
      if (!isValidPixelSize(data[key])) return t('upload.validation.pixelRange', { field: label })
    }
    return ''
  }

  const buildMetadataPayload = () => {
    const { resolving_power, mz, ...fields } = form.value
    const payload: Record<string, string | number | boolean> = {
      ...fields,
      pixel_size_horizontal: Number(fields.pixel_size_horizontal),
      pixel_size_vertical: Number(fields.pixel_size_vertical),
    }
    for (const [key, value] of Object.entries({ resolving_power, mz })) {
      if (value && Number.isFinite(Number(value))) payload[key] = Number(value)
    }
    return payload
  }

  return {
    form,
    detectedModes,
    resetForm,
    resetParsedFields,
    applyParsedSettings,
    validateMetadata,
    buildMetadataPayload,
  }
}
