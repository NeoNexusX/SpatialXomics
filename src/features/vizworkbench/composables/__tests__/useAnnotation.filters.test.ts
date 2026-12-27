import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, ref } from 'vue'
import { useAnnotation } from '../useAnnotation'
import {
  ACQUISITION,
  ionRow,
} from '@/features/vizworkbench/utils/annotation/__tests__/annotationFixture'

vi.mock('../useAnnotationSpatial', () => ({
  useAnnotationSpatial: () => ({ start: vi.fn(), cancel: vi.fn(), bump: vi.fn() }),
}))
vi.mock('../../utils/annotation/engineClient', () => ({
  createEngineClient: () => ({ dispose: vi.fn(), loadDb: vi.fn() }),
}))
vi.mock('../../utils/annotation/dbStore', () => ({ loadStoredDb: async () => null }))
vi.mock('@/features/agent/bridge/analysisContext', () => ({
  registerContextProviders: vi.fn(),
  unregisterContextProviders: vi.fn(),
}))

function setupAnnotation() {
  let ann!: ReturnType<typeof useAnnotation>
  const app = createApp({
    setup() {
      ann = useAnnotation({
        runPublicId: 'filter-test',
        acquisition: ref(ACQUISITION),
        selectedMzIndex: ref(-1),
        selectMzIndex: vi.fn(),
      })
      return () => null
    },
  })
  app.mount(document.createElement('div'))
  ann.ions.value = [ionRow(1), ionRow(2, { adduct: 'M+Cl' }), ionRow(3, { adduct: 'M+HCOO' })]
  return { ann, app }
}

beforeEach(() => localStorage.clear())

describe('annotation adduct filters', () => {
  it('shows the union of selected adducts and restores all rows when cleared', () => {
    const { ann, app } = setupAnnotation()
    expect(ann.rows.value.map((row) => row.id)).toEqual([1, 2, 3])
    ann.adductFilter.value = ['M-H', 'M+Cl']
    expect(ann.rows.value.map((row) => row.id)).toEqual([1, 2])
    ann.adductFilter.value = ['M+Cl']
    expect(ann.rows.value.map((row) => row.id)).toEqual([2])
    ann.adductFilter.value = []
    expect(ann.rows.value.map((row) => row.id)).toEqual([1, 2, 3])
    app.unmount()
  })

  it('clears every selected adduct when revealing a hidden jump target', () => {
    const { ann, app } = setupAnnotation()
    ann.adductFilter.value = ['M-H', 'M+Cl']
    ann.jumpToIon(3)
    expect(ann.hiddenJumpId.value).toBe(3)
    ann.revealHiddenJump()
    expect(ann.adductFilter.value).toEqual([])
    expect(ann.rows.value.map((row) => row.id)).toEqual([1, 2, 3])
    expect(ann.scrollRequest.value?.id).toBe(3)
    app.unmount()
  })
})
