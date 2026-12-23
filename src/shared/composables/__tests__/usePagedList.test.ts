import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import type { Page } from '@/shared/api/response'
import { usePagedList } from '../usePagedList'

/** 和后端一样：页码原样返回，越界时给空行；总页数由行数算出，零条时是 0 */
function backend(rows: string[]) {
  return vi.fn(
    async (page: number, size: number): Promise<Page<string>> => ({
      data: rows.slice((page - 1) * size, page * size),
      meta: {
        current_page: page,
        total_pages: Math.ceil(rows.length / size),
        total_records: rows.length,
      },
    }),
  )
}

const onePage = (row: string): Page<string> => ({
  data: [row],
  meta: { current_page: 1, total_pages: 1, total_records: 1 },
})

afterEach(() => vi.restoreAllMocks())

describe('usePagedList', () => {
  it('counts as loading until the first page arrives', async () => {
    const list = usePagedList(backend(['a']), { initialSize: 2 })
    expect(list.loading.value).toBe(true)
    await list.fetchPage()
    expect(list.loading.value).toBe(false)
  })

  it('falls back to the last page when the current one no longer exists', async () => {
    const rows = ['a', 'b', 'c']
    const load = backend(rows)
    const list = usePagedList(load, { initialSize: 2 })
    await list.fetchPage(2)
    expect(list.rows.value).toEqual(['c'])

    rows.pop()
    await list.fetchPage()

    expect(load).toHaveBeenLastCalledWith(1, 2)
    expect(list.rows.value).toEqual(['a', 'b'])
    expect(list.meta.current_page).toBe(1)
    expect(list.loading.value).toBe(false)
  })

  it('requests page 1 only once when there are no rows at all', async () => {
    const load = backend([])
    const list = usePagedList(load, { initialSize: 2 })
    await list.fetchPage()
    expect(load).toHaveBeenCalledTimes(1)
    expect(list.rows.value).toEqual([])
  })

  it('ignores a slow response that a newer request has replaced', async () => {
    const answers: ((page: Page<string>) => void)[] = []
    const list = usePagedList<string>(() => new Promise((resolve) => answers.push(resolve)), {
      initialSize: 2,
    })
    void list.fetchPage()
    void list.fetchPage()
    answers[1]!(onePage('new'))
    await flushPromises()
    answers[0]!(onePage('old'))
    await flushPromises()
    expect(list.rows.value).toEqual(['new'])
    expect(list.loading.value).toBe(false)
  })

  it('keeps the rows when a page fails to load, and can request that page again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const load = backend(['a', 'b', 'c'])
    const list = usePagedList(load, { initialSize: 2 })
    await list.fetchPage()
    load.mockRejectedValueOnce(new Error('offline'))
    await list.goToPage(2)
    expect(list.error.value).toBe('offline')
    expect(list.rows.value).toEqual(['a', 'b'])
    expect(list.loading.value).toBe(false)

    await list.goToPage(2)
    expect(list.error.value).toBe('')
    expect(list.rows.value).toEqual(['c'])
  })

  it('clamps goToPage, skips the current page and restarts from page 1 on a new size', async () => {
    const load = backend(['a', 'b', 'c'])
    const list = usePagedList(load, { initialSize: 2 })
    await list.fetchPage()
    await list.goToPage(9)
    expect(load).toHaveBeenLastCalledWith(2, 2)
    await list.goToPage(2)
    expect(load).toHaveBeenCalledTimes(2)
    await list.changeSize(1)
    expect(load).toHaveBeenLastCalledWith(1, 1)
  })

  it('drops a pending response after clear', async () => {
    let answer!: (page: Page<string>) => void
    const list = usePagedList<string>(() => new Promise((resolve) => (answer = resolve)), {
      initialSize: 2,
    })
    void list.fetchPage()
    list.clear()
    answer(onePage('a'))
    await flushPromises()
    expect(list.rows.value).toEqual([])
    expect(list.loading.value).toBe(false)
  })
})
