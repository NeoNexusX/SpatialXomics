import {
  CONDITIONS,
  MALDI_MATRICES,
  MALDI_MATRIX_APPLICATIONS,
  ORGANISMS,
  ORGANISM_PARTS,
  SAMPLE_GROWTH_CONDITIONS,
  SAMPLE_STABILIZATIONS,
  SPECTRUM_MODES,
  STORAGE_MODES,
  TISSUE_MODIFICATIONS,
} from '@/features/datasets/constants/datasetMetadata'
import { getInstrumentFields } from '@/features/datasets/constants/fileMetadataFields'
import { sourceFamilyOf } from '@/features/datasets/utils/ionSourceRules'
import { t } from '@/i18n'

/** 表单和提交校验共用字段名、显示文字和必填条件。 */
export function getUploadFields(ionSource: string) {
  const family = sourceFamilyOf(ionSource)
  const isMaldi = family === 'maldi'
  return {
    polarity: { key: 'polarity', label: t('common.meta.polarity'), required: true },
    instruments: getInstrumentFields(),
    pixels: [
      { key: 'pixel_size_horizontal', label: t('upload.form.pixelSizeX'), required: true },
      { key: 'pixel_size_vertical', label: t('upload.form.pixelSizeY'), required: true },
    ],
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
    matrices: [
      {
        key: 'maldi_matrix',
        label: t('common.meta.maldiMatrix'),
        options: MALDI_MATRICES,
        required: isMaldi,
      },
      {
        key: 'maldi_matrix_application',
        label: t('upload.form.maldiMatrixApplication'),
        options: MALDI_MATRIX_APPLICATIONS,
        required: isMaldi,
      },
    ],
    samples: [
      { key: 'organism', label: t('common.meta.organism'), options: ORGANISMS, required: true },
      {
        key: 'organism_part',
        label: t('common.meta.organismPart'),
        options: ORGANISM_PARTS,
        required: true,
      },
      { key: 'condition', label: t('common.meta.condition'), options: CONDITIONS, required: true },
      {
        key: 'sample_stabilization',
        label: t('common.meta.sampleStabilization'),
        options: SAMPLE_STABILIZATIONS,
        required: true,
      },
      {
        key: 'sample_growth_conditions',
        label: t('upload.form.sampleGrowthConditions'),
        options: SAMPLE_GROWTH_CONDITIONS,
        required: false,
      },
      {
        key: 'tissue_modification',
        label: t('common.meta.tissueModification'),
        options: TISSUE_MODIFICATIONS,
        required: false,
      },
    ],
  } as const
}
