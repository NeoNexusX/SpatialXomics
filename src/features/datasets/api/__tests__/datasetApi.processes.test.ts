import { beforeEach, describe, expect, it, vi } from 'vitest'

// datasetApi 只消费 auth_api 的方法调用，mock 掉 httpClient 即可断言请求形状
vi.mock('@/shared/api/httpClient', () => ({
  auth_api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}))

import { auth_api } from '@/shared/api/httpClient'
import { countNonDirectProcesses, deleteProcess, listMyProcesses } from '../datasetApi'

const post = vi.mocked(auth_api.post)

describe('countNonDirectProcesses', () => {
  beforeEach(() => {
    post.mockReset()
  })

  const page = (
    data: Array<Partial<{ public_id: string; params_json: string; status: string }>>,
    totalPages = 1,
    totalRecords = data.length,
  ) => ({
    data: { data, meta: { current_page: 1, total_pages: totalPages, total_records: totalRecords } },
  })

  it('excludes direct runs and accumulates across pages', async () => {
    post
      .mockResolvedValueOnce(
        page(
          [
            { public_id: 'TestPuBLicRun001', params_json: '__RAW_CONVERT__' },
            { public_id: 'TestPuBLicRun002', params_json: '{"noise_reduction":{}}' },
            { public_id: 'TestPuBLicRun003', params_json: '__RAW_CONVERT__' },
            { public_id: 'TestPuBLicRun004', params_json: '{"peak_align":{}}' },
          ],
          2,
          6,
        ),
      )
      .mockResolvedValueOnce(
        page([{ public_id: 'TestPuBLicRun005', params_json: '{"normalization":{}}' }], 2, 6),
      )

    await expect(countNonDirectProcesses()).resolves.toBe(3)
    expect(post).toHaveBeenCalledTimes(2)
    expect(post).toHaveBeenNthCalledWith(
      1,
      '/processes/mine',
      {},
      { params: { page: 1, size: 100 } },
    )
    expect(post).toHaveBeenNthCalledWith(
      2,
      '/processes/mine',
      {},
      { params: { page: 2, size: 100 } },
    )
  })

  it('stops paging as soon as the limit is reached', async () => {
    post.mockResolvedValueOnce(
      page(
        [
          { public_id: 'TestPuBLicRun001', params_json: '{"noise_reduction":{}}' },
          { public_id: 'TestPuBLicRun002', params_json: '{"baseline_correction":{}}' },
          { public_id: 'TestPuBLicRun003', params_json: '{"normalization":{}}' },
          { public_id: 'TestPuBLicRun004', params_json: '{"peak_pick":{}}' },
          { public_id: 'TestPuBLicRun005', params_json: '{"peak_align":{}}' },
          { public_id: 'TestPuBLicRun006', params_json: '__RAW_CONVERT__' },
          { public_id: 'TestPuBLicRun007', params_json: '__RAW_CONVERT__' },
        ],
        5,
        500,
      ),
    )

    await expect(countNonDirectProcesses()).resolves.toBe(5)
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('returns zero when every run is a direct conversion', async () => {
    post.mockResolvedValueOnce(
      page([
        { public_id: 'TestPuBLicRun001', params_json: '__RAW_CONVERT__' },
        { public_id: 'TestPuBLicRun002', params_json: '__RAW_CONVERT__' },
      ]),
    )

    await expect(countNonDirectProcesses()).resolves.toBe(0)
  })

  it('counts processing runs returned by the list', async () => {
    post.mockResolvedValueOnce(
      page([
        {
          public_id: 'TestPuBLicRun001',
          status: 'processing',
          params_json: '{"noise_reduction":{}}',
        },
        { public_id: 'TestPuBLicRun002', status: 'completed', params_json: '{"normalization":{}}' },
      ]),
    )

    await expect(countNonDirectProcesses()).resolves.toBe(2)
  })
})

describe('listMyProcesses', () => {
  beforeEach(() => {
    post.mockReset()
  })

  it('sends POST with mandatory (empty by default) RunFilter body and page/size query', async () => {
    post.mockResolvedValue({
      data: { data: [], meta: { current_page: 1, total_pages: 1, total_records: 0 } },
    })

    await listMyProcesses(2, 20)

    expect(post).toHaveBeenCalledWith('/processes/mine', {}, { params: { page: 2, size: 20 } })
  })

  it('passes fuzzy filter fields in the body', async () => {
    post.mockResolvedValue({
      data: { data: [], meta: { current_page: 1, total_pages: 1, total_records: 0 } },
    })

    await listMyProcesses(1, 10, { filename: 'kidney', params: 'tolerance' })

    expect(post).toHaveBeenCalledWith(
      '/processes/mine',
      { filename: 'kidney', params: 'tolerance' },
      { params: { page: 1, size: 10 } },
    )
  })

  it('normalizes a plain array response into { data, meta }', async () => {
    const rows = [{ public_id: 'TestPuBLicRun001' }, { public_id: 'TestPuBLicRun002' }]
    post.mockResolvedValue({ data: rows })

    const result = await listMyProcesses()

    expect(result).toEqual({
      data: rows,
      meta: { current_page: 1, total_pages: 1, total_records: 2 },
    })
  })

  it('keeps the { data, meta } envelope when present', async () => {
    const body = {
      data: [{ public_id: 'TestPuBLicRun001' }],
      meta: { current_page: 2, total_pages: 3, total_records: 25 },
    }
    post.mockResolvedValue({ data: body })

    const result = await listMyProcesses()

    expect(result).toEqual(body)
  })
})

it('deletes by full, case-sensitive public_id', async () => {
  const id = '0AbC12345678XyZ9'
  const del = vi.mocked(auth_api.delete)
  del.mockResolvedValue({ data: { public_id: id, status: 'deleted' } })
  await deleteProcess(id)
  expect(del).toHaveBeenCalledWith(`/processes/${id}`)
})
