import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SystemPrompt } from '../../system-prompt'
import { ToolRuntime } from '../../tools'
import * as backend from '../index'
import {
  listPublicFiles,
  listUserFiles,
  getFileMetadata,
  listMyProcesses,
} from '@/features/datasets/api/datasetApi'
import type { ProcessItem } from '@/features/datasets/types/dataset'
import { getUserQuota } from '@/shared/api/quotaApi'

vi.mock('@/features/datasets/api/datasetApi', () => ({
  listPublicFiles: vi.fn(),
  listUserFiles: vi.fn(),
  getFileMetadata: vi.fn(),
  listMyProcesses: vi.fn(),
}))
vi.mock('@/shared/api/quotaApi', () => ({ getUserQuota: vi.fn() }))
let ctx: Context
beforeEach(async () => {
  ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(backend)
})
afterEach(async () => {
  await ctx.fiber.dispose()
  vi.clearAllMocks()
})

const run = (name: string, args = {}) =>
  ctx.tools.execute({
    name,
    arguments: args,
    callId: 'test',
    signal: new AbortController().signal,
  })

it('preserves public_id through list to metadata and exposes pagination', async () => {
  const publicId = '0012345678901234'
  vi.mocked(listPublicFiles).mockResolvedValue({
    data: [{ public_id: publicId, filename: 'brain.imzML', uploaded_at: '2026-11-03' }],
    meta: { current_page: 1, total_pages: 3, total_records: 30 },
  })
  vi.mocked(getFileMetadata).mockResolvedValue({ public_id: publicId, organism: 'Mouse' })
  const list = await run('list_files')
  expect(list.content).toContain(`public_id=${publicId}`)
  expect(list.content).toContain('page: 1 / 3')
  expect(list.content).toContain('2026-11-03')
  expect((await run('get_file_metadata', { fileId: publicId })).content).toContain(
    'organism: Mouse',
  )
  expect(getFileMetadata).toHaveBeenCalledWith(publicId, expect.any(AbortSignal))
})

it('tells which file a process belongs to and which steps it ran', async () => {
  const run1 = { status: 'completed', created_at: '2026-11-03T08:30:15', filename: 'brain.imzML' }
  vi.mocked(listMyProcesses).mockResolvedValue({
    data: [
      { ...run1, id: 7, params_json: '{"normalization":{},"peak_pick":{},"peak_align":null}' },
      { ...run1, id: 8, params_json: '__RAW_CONVERT__' },
    ] as ProcessItem[],
    meta: { current_page: 1, total_pages: 1, total_records: 2 },
  })
  const { content } = await run('list_my_processes')
  expect(content).toContain(
    '- #7 | brain.imzML | Normalization + Peak Picking | completed | 2026-11-03T08:30',
  )
  expect(content).toContain('- #8 | brain.imzML | Direct conversion (no preprocessing) | completed')
})

it('passes execution signals to every backend request', async () => {
  const emptyPage = { data: [], meta: { current_page: 1, total_pages: 1, total_records: 0 } }
  vi.mocked(listPublicFiles).mockResolvedValue(emptyPage)
  vi.mocked(listUserFiles).mockResolvedValue(emptyPage)
  vi.mocked(getFileMetadata).mockResolvedValue({ public_id: '0012345678901234' })
  vi.mocked(listMyProcesses).mockResolvedValue(emptyPage)
  vi.mocked(getUserQuota).mockResolvedValue({} as never)
  for (const name of [
    'list_files',
    'list_my_files',
    'get_file_metadata',
    'list_my_processes',
    'get_user_quota',
  ])
    expect((await run(name, { fileId: '0012345678901234' })).isError).toBe(false)
  for (const fn of [
    listPublicFiles,
    listUserFiles,
    getFileMetadata,
    listMyProcesses,
    getUserQuota,
  ]) {
    const call = vi.mocked(fn).mock.calls[0]!
    expect(call[call.length - 1]).toBeInstanceOf(AbortSignal)
  }
})

it('turns an authentication failure into an actionable tool error', async () => {
  vi.mocked(listUserFiles).mockRejectedValue(
    Object.assign(new Error('Login required'), { response: { status: 401 } }),
  )
  expect(await run('list_my_files')).toMatchObject({
    isError: true,
    content: expect.stringContaining('HTTP 401: Login required'),
  })
})
