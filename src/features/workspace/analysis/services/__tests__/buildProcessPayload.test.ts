import { describe, expect, it } from 'vitest'
import {
  allMethodGroups,
  buildDefaultMethodParams,
} from '@/features/workspace/analysis/composables/usePreprocessingMethods'
import { buildProcessPayload } from '../buildProcessPayload'

const PUBLIC_ID = 'qW3rT5yU7iO9pA1s'

/** 默认参数上改几项，再勾选方法 */
function algorithmsFor(
  selectedMethods: Record<string, string>,
  overrides: Record<string, string | number> = {},
) {
  return buildProcessPayload({
    filePublicId: PUBLIC_ID,
    selectedMethods,
    methodParams: { ...buildDefaultMethodParams(), ...overrides },
    methodGroups: allMethodGroups,
  })
}

describe('buildProcessPayload', () => {
  it('sends the 16-char public id and only the selected methods', () => {
    expect(algorithmsFor({ noise: '', baseline: 'snip_numba' })).toEqual({
      file_public_id: PUBLIC_ID,
      algorithms: { baseline_correction: { method: 'snip_numba' } },
    })
  })

  it('adds the fixed parameters of peak picking and alignment', () => {
    expect(algorithmsFor({ pick: 'diff', align: 'align_py' }).algorithms).toEqual({
      peak_pick: { method: 'mad', snr: 2, return_type: 'height', width: 5, backend: 'python' },
      // 后端的 peak_align 没有 method 字段
      peak_align: { binfun: 'min', min_frequency: 0.01, units: 'ppm', binratio: 2 },
    })
  })

  it.each([
    ['', undefined],
    ['   ', undefined],
    [' 768.5 ', '768.5'],
  ])('sends Ref m/z %j as %j, leaving blanks to the backend', (input, ref) => {
    const { normalization } = algorithmsFor(
      { norm: 'ref_numba' },
      { 'norm.ref_numba.ref': input },
    ).algorithms
    expect(normalization).toEqual({
      method: 'ref_numba',
      scale: 1,
      ref_tolerance: 0.1,
      ...(ref && { ref }),
    })
  })
})
