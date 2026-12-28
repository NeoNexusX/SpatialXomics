import { SPECTRUM_MODES, STORAGE_MODES } from '@/features/datasets/constants/datasetMetadata'
import {
  INSTRUMENT_FIELDS,
  MATRIX_FIELDS,
  PIXEL_FIELDS,
  POLARITY_FIELD,
  RESOLUTION_FIELDS,
  SAMPLE_FIELDS,
  withLabels,
} from '@/features/datasets/constants/fileMetadataFields'
import { isHumanOrganism } from '@/features/datasets/utils/ethicsRules'
import { sourceFamilyOf } from '@/features/datasets/utils/ionSourceRules'
import { t } from '@/i18n'

/** 表单和提交校验共用字段名、显示文字和必填条件。 */
export function getUploadFields(ionSource: string, organism: string) {
  const family = sourceFamilyOf(ionSource)
  const isMaldi = family === 'maldi'
  return {
    polarity: { ...POLARITY_FIELD, label: POLARITY_FIELD.label() },
    instruments: withLabels(INSTRUMENT_FIELDS),
    pixels: withLabels(PIXEL_FIELDS).map((field) => ({ ...field, required: true })),
    modes: [
      {
        key: 'spectrum_mode',
        label: t('common.meta.spectrumMode'),
        options: SPECTRUM_MODES,
        required: true,
      },
      {
        key: 'storage_mode',
        label: t('common.meta.storageMode'),
        options: STORAGE_MODES,
        required: true,
      },
    ],
    solvent: {
      key: 'solvent',
      label: isMaldi ? t('upload.form.matrixSolvent') : t('common.meta.solvent'),
      required: family === 'esi',
    },
    matrices: withLabels(MATRIX_FIELDS).map((field) => ({ ...field, required: isMaldi })),
    resolution: withLabels(RESOLUTION_FIELDS),
    samples: withLabels(SAMPLE_FIELDS),
    ethics: {
      key: 'ethics_approval_number',
      label: t('common.meta.ethicsApprovalNumber'),
      required: isHumanOrganism(organism),
    },
  } as const
}
