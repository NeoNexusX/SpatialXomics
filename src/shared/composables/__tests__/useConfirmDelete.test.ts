import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { useConfirmDelete } from '../useConfirmDelete'

const { showToast } = vi.hoisted(() => ({ showToast: vi.fn() }))
vi.mock('@/shared/composables/useToast', () => ({ useToast: () => ({ showToast }) }))

afterEach(() => {
  vi.restoreAllMocks()
  showToast.mockReset()
})

describe('useConfirmDelete', () => {
  it('can confirm the next item while the previous one is still being deleted', async () => {
    const finish: Record<string, () => void> = {}
    const onDelete = vi.fn((id: string) => new Promise<void>((resolve) => (finish[id] = resolve)))
    const flow = useConfirmDelete({ onDelete })

    flow.open('a')
    void flow.confirm()
    flow.open('b')
    finish.a!()
    await flushPromises()
    expect(flow.isOpen).toBe(true)

    void flow.confirm()
    expect(onDelete).toHaveBeenLastCalledWith('b')
    expect([...flow.deletingIds]).toEqual(['b'])
    finish.b!()
    await flushPromises()
    expect(flow.deletingIds.size).toBe(0)
  })

  it('deletes nothing after the dialog was cancelled', async () => {
    const onDelete = vi.fn(async () => {})
    const flow = useConfirmDelete({ onDelete })
    flow.open('a')
    flow.cancel()
    await flow.confirm()
    expect(onDelete).not.toHaveBeenCalled()
  })

  it('reports a failed delete and releases the item', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const flow = useConfirmDelete({ onDelete: async () => Promise.reject(new Error('in use')) })
    flow.open('a')
    await flow.confirm()
    expect(showToast).toHaveBeenCalledWith('in use', 'error')
    expect(flow.deletingIds.size).toBe(0)
  })
})
