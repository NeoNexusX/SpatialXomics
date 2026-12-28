import type { FilePublicId } from '@/features/datasets/types/dataset'
import {
  buildParamKey,
  type MethodGroup,
  type MethodItem,
} from '@/features/workspace/analysis/composables/usePreprocessingMethods'

interface BuildProcessPayloadOptions {
  filePublicId: FilePublicId
  selectedMethods: Record<string, string>
  methodParams: Record<string, string | number>
  methodGroups: MethodGroup[]
}

const BACKEND_ALGORITHM_KEYS: Record<string, string> = {
  noise: 'noise_reduction',
  baseline: 'baseline_correction',
  norm: 'normalization',
  pick: 'peak_pick',
  align: 'peak_align',
}

/** 界面上不提供、固定带上的参数 */
const FIXED_PARAMS: Record<string, Record<string, unknown>> = {
  pick: { backend: 'python' },
  align: { units: 'ppm', binratio: 2 },
}

/** 方法的参数表：text / float 留空表示用后端默认值，不提交 */
function collectParams(
  groupKey: string,
  method: MethodItem,
  methodParams: Record<string, string | number>,
): Record<string, unknown> {
  const params: Record<string, unknown> = {}
  for (const { key, type, default: fallback } of method.params ?? []) {
    const raw = methodParams[buildParamKey(groupKey, method.id, key)]
    // 只敲了空格的输入框看起来是空的，不该原样提交
    const value = type === 'text' && typeof raw === 'string' ? raw.trim() : raw
    if ((type === 'text' || type === 'float') && (value === '' || value === undefined)) continue
    params[key] = value ?? fallback
  }
  return params
}

/** POST /processes 的请求体 */
export function buildProcessPayload(options: BuildProcessPayloadOptions) {
  const algorithms: Record<string, Record<string, unknown>> = {}
  for (const group of options.methodGroups) {
    const backendKey = BACKEND_ALGORITHM_KEYS[group.key]
    const method = group.methods.find((item) => item.id === options.selectedMethods[group.key])
    if (!backendKey || !method) continue
    algorithms[backendKey] = {
      // 后端的 peak_align 只有一种算法，没有 method 字段
      ...(group.key !== 'align' && { method: method.id }),
      ...collectParams(group.key, method, options.methodParams),
      ...FIXED_PARAMS[group.key],
    }
  }
  return { file_public_id: options.filePublicId, algorithms }
}
