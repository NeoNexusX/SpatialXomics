import type { File } from '../types/dataset'
import { isHumanOrganism } from './ethicsRules'
import { englishOnlyError } from '@/shared/utils/normalizeOtherInput'
import { t } from '@/i18n'

/*
 * 数据集元数据的编辑草稿 ⇄ PATCH 载荷（纯函数）。
 * 草稿键就是后端字段名，值全部是输入框里的字符串；载荷只含改过的字段。
 */

/** 后端允许修改的文字字段（spectrum_mode / storage_mode 不可改） */
const TEXT_KEYS = [
  'organism',
  'organism_part',
  'condition',
  'sample_growth_conditions',
  'sample_stabilization',
  'tissue_modification',
  'ethics_approval_number',
  'maldi_matrix',
  'maldi_matrix_application',
  'solvent',
  'polarity',
  'ionisation_source',
  'instrument_model',
  'analyzer',
] as const

/** 数值字段，后端要求 >= 0，0 表示未填写 */
const NUMBER_KEYS = [
  'pixel_size_horizontal',
  'pixel_size_vertical',
  'resolving_power',
  'mz',
] as const

export const FILE_METADATA_KEYS = [...TEXT_KEYS, ...NUMBER_KEYS] as const

type TextKey = (typeof TEXT_KEYS)[number]
type NumberKey = (typeof NUMBER_KEYS)[number]
export type FileMetadataKey = TextKey | NumberKey

export type FileMetadataDraft = Record<FileMetadataKey, string>
export type FileMetadataPatch = Partial<Record<TextKey, string> & Record<NumberKey, number>>
export type FileMetadataErrors = Partial<Record<FileMetadataKey, string>>

/** 后端字段名 → 前端 File 的字段名 */
export const FILE_FIELD_NAMES = {
  organism: 'organism',
  organism_part: 'organismPart',
  condition: 'condition',
  sample_growth_conditions: 'sampleGrowthConditions',
  sample_stabilization: 'sampleStabilization',
  tissue_modification: 'tissueModification',
  ethics_approval_number: 'ethicsApprovalNumber',
  maldi_matrix: 'maldiMatrix',
  maldi_matrix_application: 'maldiMatrixApplication',
  solvent: 'solvent',
  polarity: 'polarity',
  ionisation_source: 'ionSource',
  instrument_model: 'instrumentModel',
  analyzer: 'analyzer',
  pixel_size_horizontal: 'pixelSizeHorizontal',
  pixel_size_vertical: 'pixelSizeVertical',
  resolving_power: 'resolvingPower',
  mz: 'mz',
} as const satisfies Record<FileMetadataKey, keyof File>

function isNumberKey(key: FileMetadataKey): key is NumberKey {
  return (NUMBER_KEYS as readonly string[]).includes(key)
}

export function toFileMetadataDraft(file: File): FileMetadataDraft {
  return Object.fromEntries(
    FILE_METADATA_KEYS.map((key) => [key, String(file[FILE_FIELD_NAMES[key]] ?? '')]),
  ) as FileMetadataDraft
}

const DECIMAL_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

/** 空串按后端口径转成 0；非法、负数或溢出的返回 null */
function parseNumber(value: string): number | null {
  const trimmed = value.trim()
  if (!trimmed) return 0
  const number = DECIMAL_NUMBER.test(trimmed) ? Number(trimmed) : NaN
  return Number.isFinite(number) && number >= 0 ? number : null
}

export function changedFileMetadataKeys(file: File, draft: FileMetadataDraft): FileMetadataKey[] {
  const current = toFileMetadataDraft(file)
  return FILE_METADATA_KEYS.filter((key) => draft[key] !== current[key])
}

/** 清空文字发 ''，清空数值发 0；非法数值跳过，由表单校验拦住 */
export function buildFileMetadataPatch(file: File, draft: FileMetadataDraft): FileMetadataPatch {
  const current = toFileMetadataDraft(file)
  const patch: FileMetadataPatch = {}
  for (const key of changedFileMetadataKeys(file, draft)) {
    if (!isNumberKey(key)) {
      patch[key] = draft[key]
      continue
    }
    const next = parseNumber(draft[key])
    if (next !== null && next !== parseNumber(current[key])) patch[key] = next
  }
  return patch
}

/** 后端可能按较低精度保存数值，列出和提交值不同的字段 */
export function findFileMetadataNumberAdjustments(patch: FileMetadataPatch, saved: File) {
  return NUMBER_KEYS.flatMap((key) => {
    const submitted = patch[key]
    const stored = saved[FILE_FIELD_NAMES[key]]
    if (submitted === undefined || stored === undefined || stored === submitted) return []
    return [{ key, submitted, stored }]
  })
}

/** 后端按 Unicode 码点计算的长度上限 */
const MAX_TEXT_LENGTH = 128
const tooLong = () => t('datasets.metadata.tooLong', { max: MAX_TEXT_LENGTH })

/** 超长时返回提示，合规返回 '' */
export function textLengthError(value: string): string {
  return [...value].length > MAX_TEXT_LENGTH ? tooLong() : ''
}

/** 物种、组织部位、离子源会拼进文件名：后端文件名不收这些符号，% 还会被 CDN 拦下 */
const FILENAME_KEYS: readonly string[] = ['organism', 'organism_part', 'ionisation_source']
const FILENAME_BANNED_RE = /[%/\\<>:"|?*]/g

/** 自填文字的错误提示，合规返回 '' */
export function customTextError(key: string, value: string): string {
  const error = englishOnlyError(value)
  if (error || !FILENAME_KEYS.includes(key)) return error
  const chars = [...new Set(value.match(FILENAME_BANNED_RE))]
  return chars.length ? t('common.input.symbolsNotAllowed', { chars: chars.join(' ') }) : ''
}

function lacksEthics(draft: FileMetadataDraft): boolean {
  return isHumanOrganism(draft.organism) && !draft.ethics_approval_number.trim()
}

/** 只检查改过的字段：没改的不进载荷，不该拦住保存 */
export function validateFileMetadataDraft(file: File, draft: FileMetadataDraft) {
  const errors: FileMetadataErrors = {}
  for (const key of changedFileMetadataKeys(file, draft)) {
    const value = draft[key]
    let error: string
    if (isNumberKey(key)) {
      error = parseNumber(value) === null ? t('datasets.metadata.invalidNumber') : ''
    } else {
      error = textLengthError(value)
      // 审批号照批件填写，可以含中文
      if (key !== 'ethics_approval_number') error ||= customTextError(key, value)
    }
    if (error) errors[key] = error
  }
  // 本来就空着的旧数据可以不补；原本合规的，不能改成人源却没有审批号
  if (lacksEthics(draft) && !lacksEthics(toFileMetadataDraft(file))) {
    errors.ethics_approval_number = t('datasets.metadata.ethicsRequired')
  }
  return errors
}

/** 把 422 的 detail 数组拆成对应到字段的提示，和对不上字段的其他提示 */
export function readFileMetadataIssues(detail: unknown) {
  const fields: FileMetadataErrors = {}
  const others: string[] = []
  for (const issue of Array.isArray(detail) ? detail : []) {
    const { loc, msg, type } = (issue ?? {}) as { loc?: unknown[]; msg?: string; type?: string }
    const key = FILE_METADATA_KEYS.find((name) => loc?.includes(name))
    let message = msg || 'Invalid value'
    if (type === 'string_too_long') message = tooLong()
    else if (key && isNumberKey(key)) message = t('datasets.metadata.invalidNumber')
    if (key) fields[key] = message
    else others.push(message)
  }
  return { fields, others }
}
