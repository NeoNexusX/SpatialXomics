import { expect, it, vi } from 'vitest'
import { auth_api } from '@/shared/api/httpClient'
import { createClustering } from '../clusteringApi'

vi.mock('@/shared/api/httpClient', () => ({ auth_api: { post: vi.fn() } }))

it('uses the full public ID and verifies the returned clustering run matches case', async () => {
  const id = '0AbC12345678XyZ9'
  const post = vi.mocked(auth_api.post)
  post.mockResolvedValueOnce({ data: { public_id: id } })
  await expect(createClustering(id)).resolves.toMatchObject({ public_id: id })
  expect(post).toHaveBeenCalledWith(`/processes/${id}/clustering`, undefined, { signal: undefined })
  post.mockResolvedValueOnce({ data: { public_id: id.toLowerCase() } })
  await expect(createClustering(id)).rejects.toThrow(/public_id/)
  expect(post).toHaveBeenCalledTimes(2)
})
