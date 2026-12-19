import { describe, expect, it, vi } from 'vitest'

vi.mock('@/features/workspace/analysis/composables/usePreprocessingMethods', () => ({
  buildParamKey: (group: string, method: string, key: string) => `${group}.${method}.${key}`,
}))

import { buildProcessPayload } from '../buildProcessPayload'

const PUBLIC_ID = 'qW3rT5yU7iO9pA1s'

describe('buildProcessPayload', () => {
  it('sends the source file as a 16-char file_public_id string, never a numeric file_id', () => {
    const payload = buildProcessPayload({
      selectedDataset: { publicId: PUBLIC_ID } as any,
      selectedMethods: {},
      methodParams: {},
      methodGroups: [],
    })

    expect(payload.file_public_id).toBe(PUBLIC_ID)
    expect(typeof payload.file_public_id).toBe('string')
    expect(payload).not.toHaveProperty('file_id')
    expect(payload.algorithms).toEqual({})
  })

  it('carries baseline method selection into algorithms', () => {
    const payload = buildProcessPayload({
      selectedDataset: { publicId: PUBLIC_ID } as any,
      selectedMethods: { baseline: 'polynomial' },
      methodParams: {},
      methodGroups: [
        { key: 'baseline', methods: [{ id: 'polynomial' }] },
      ] as any,
    })

    expect(payload.file_public_id).toBe(PUBLIC_ID)
    expect(payload.algorithms.baseline_correction).toEqual({ method: 'polynomial' })
  })

  it('leaves a blank text parameter out of the payload and trims it when filled', () => {
    const normalizationFor = (ref?: string) =>
      buildProcessPayload({
        selectedDataset: { publicId: PUBLIC_ID } as any,
        selectedMethods: { norm: 'ref_numba' },
        methodParams: ref === undefined ? {} : { 'norm.ref_numba.ref': ref },
        methodGroups: [
          { key: 'norm', methods: [{ id: 'ref_numba', params: [{ key: 'ref', type: 'text' }] }] },
        ] as any,
      }).algorithms.normalization

    // Ref m/z 不填（包括只敲了空格）就不传，由后端决定默认行为
    expect(normalizationFor(undefined)).toEqual({ method: 'ref_numba' })
    expect(normalizationFor('')).toEqual({ method: 'ref_numba' })
    expect(normalizationFor('   ')).toEqual({ method: 'ref_numba' })
    expect(normalizationFor(' 768.5 ')).toEqual({ method: 'ref_numba', ref: '768.5' })
  })
})
