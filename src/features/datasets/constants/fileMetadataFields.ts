import { INSTRUMENT_MODELS, manufacturerOf } from './instruments'
import {
  ANALYZERS,
  CONDITIONS,
  ION_SOURCES,
  MALDI_MATRICES,
  MALDI_MATRIX_APPLICATIONS,
  ORGANISMS,
  ORGANISM_PARTS,
  POLARITIES,
  SAMPLE_GROWTH_CONDITIONS,
  SAMPLE_STABILIZATIONS,
  TISSUE_MODIFICATIONS,
} from './datasetMetadata'
import type { File } from '../types/dataset'
import { FILE_FIELD_NAMES } from '../utils/fileMetadataPatch'
import { t } from '@/i18n'

/*
 * 上传、编辑、筛选、集合汇总和只读展示共用的字段表。key 是后端字段名；
 * required 指上传和创建集合时必填；label 要在模板或 computed 里取，才会随语言切换。
 */

export const SAMPLE_FIELDS = [
  {
    key: 'organism',
    label: () => t('common.meta.organism'),
    options: ORGANISMS,
    required: true,
  },
  {
    key: 'organism_part',
    label: () => t('common.meta.organismPart'),
    options: ORGANISM_PARTS,
    required: true,
  },
  {
    key: 'condition',
    label: () => t('common.meta.condition'),
    options: CONDITIONS,
    required: true,
  },
  {
    key: 'sample_stabilization',
    label: () => t('common.meta.sampleStabilization'),
    options: SAMPLE_STABILIZATIONS,
    required: true,
  },
  {
    key: 'sample_growth_conditions',
    label: () => t('common.meta.growthConditions'),
    options: SAMPLE_GROWTH_CONDITIONS,
    required: false,
  },
  {
    key: 'tissue_modification',
    label: () => t('common.meta.tissueModification'),
    options: TISSUE_MODIFICATIONS,
    required: false,
  },
] as const

/** 是否必填取决于离子源，见 upload/utils/metadataFields.ts */
export const MATRIX_FIELDS = [
  { key: 'maldi_matrix', label: () => t('common.meta.maldiMatrix'), options: MALDI_MATRICES },
  {
    key: 'maldi_matrix_application',
    label: () => t('common.meta.matrixApplication'),
    options: MALDI_MATRIX_APPLICATIONS,
  },
] as const

export const POLARITY_FIELD = {
  key: 'polarity',
  label: () => t('common.meta.polarity'),
  options: POLARITIES,
  required: true,
} as const

export const INSTRUMENT_FIELDS = [
  {
    key: 'instrument_model',
    label: () => t('common.meta.instrumentModel'),
    options: INSTRUMENT_MODELS,
    required: false,
    groupOf: manufacturerOf,
  },
  { key: 'analyzer', label: () => t('common.meta.analyzer'), options: ANALYZERS, required: true },
  {
    key: 'ionisation_source',
    label: () => t('common.meta.ionisationSource'),
    options: ION_SOURCES,
    required: true,
  },
] as const

export const PIXEL_FIELDS = [
  { key: 'pixel_size_horizontal', label: () => t('upload.form.pixelSizeX'), example: 50 },
  { key: 'pixel_size_vertical', label: () => t('upload.form.pixelSizeY'), example: 50 },
] as const

export const RESOLUTION_FIELDS = [
  { key: 'mz', label: () => 'm/z', example: 200 },
  { key: 'resolving_power', label: () => t('common.meta.resolvingPower'), example: 140000 },
] as const

/** 把 label 换成当前语言的文字 */
export function withLabels<T extends { label: () => string }>(fields: readonly T[]) {
  return fields.map((field) => ({ ...field, label: field.label() }))
}

/** 样本信息的标签和原始取值，详情页和结果页共用 */
export function sampleInfo(file: File) {
  return [
    ...SAMPLE_FIELDS.map(({ key, label }) => ({
      label: label(),
      value: file[FILE_FIELD_NAMES[key]] ?? '',
    })),
    { label: t('common.meta.ethicsApprovalNumber'), value: file.ethicsApprovalNumber ?? '' },
  ]
}
