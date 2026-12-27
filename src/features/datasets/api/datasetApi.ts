import type { AxiosInstance } from 'axios'
import { auth_api, api } from '@/shared/api/httpClient'
import { toPage, unwrap, type Page } from '@/shared/api/response'
import { authStorage } from '@/shared/auth/authStorage'
import type { FileMetadataPatch } from '@/features/datasets/utils/fileMetadataPatch'
import type {
  DownloadRawResponse,
  FilePublicId,
  FilePublicResponse,
  ProcessItem,
  ProcessingStats,
} from '@/features/datasets/types/dataset'
import { isDirectRun } from '@/shared/utils/processRun'

// GET /files/{public_id}/metadata — 后端强制登录，任意登录用户可看（含私有）。
// 未登录时走匿名客户端并跳过全局 401 跳转，由调用方就地引导登录
export async function getFileMetadata(
  publicId: FilePublicId,
  signal?: AbortSignal,
): Promise<FilePublicResponse> {
  const authed = !!authStorage.getToken()
  const config = { signal, ...(!authed && { skipAuthRedirect: true }) }
  return unwrap((authed ? auth_api : api).get(`/files/${publicId}/metadata`, config))
}

// GET /files/{public_id}/download_raw — 需登录：后端校验权限与配额后即时返回 imzML + ibd 的
// CDN 直链（已包含限时 sxauth 凭证）。只能走 auth_api：匿名客户端不带 token，必然 401，
// 而全局 401 拦截会把它当成会话失效、清掉登录态。
export async function getDownloadRaw(publicId: FilePublicId): Promise<DownloadRawResponse> {
  return unwrap(auth_api.get(`/files/${publicId}/download_raw`))
}

// DELETE /files/{public_id} — 响应回传 public_id
export async function deleteFile(publicId: FilePublicId): Promise<{ public_id: string }> {
  return unwrap(auth_api.delete(`/files/${publicId}`))
}

// PUT /files/{public_id}/set_public — 响应回传 public_id
export async function setFilePublic(publicId: FilePublicId): Promise<{ public_id: string }> {
  return unwrap(auth_api.put(`/files/${publicId}/set_public`))
}

// PATCH /files/{public_id} — 只更新请求里带的字段，仅文件持有者和管理员可改，返回更新后的文件
export async function patchFileMetadata(
  publicId: FilePublicId,
  patch: FileMetadataPatch,
): Promise<FilePublicResponse> {
  return unwrap(auth_api.patch<FilePublicResponse>(`/files/${publicId}`, patch))
}

/** 文件列表服务端排序（sort_by/order 白名单与后端一致，非法值 422） */
export interface FileListSort {
  sortBy: 'uploaded_at' | 'size'
  order: 'asc' | 'desc'
}

type FileListQuery = [
  /** 键是后端字段名；空串和空数组等于不筛选 */
  filters: Record<string, string | string[]>,
  page: number,
  size: number,
  sort?: FileListSort,
  signal?: AbortSignal,
]

/** 筛选条件走请求体，分页和排序走 query；同值行由后端按 public_id 倒序兜底 */
async function listFilePage(
  client: AxiosInstance,
  path: string,
  [filters, page, size, sort, signal]: FileListQuery,
): Promise<Page<FilePublicResponse>> {
  const params = { page, size, sort_by: sort?.sortBy, order: sort?.order }
  return toPage(await unwrap(client.post(path, filters, { params, signal })))
}

/** 公开数据集，免登录 */
export const listPublicFiles = (...query: FileListQuery) =>
  listFilePage(api, '/files/list_files', query)

/** 当前用户的数据集 */
export const listUserFiles = (...query: FileListQuery) =>
  listFilePage(auth_api, '/files/list_user_files', query)

/** 新建（或复用已有）处理任务的返回 */
export interface CreatedProcess {
  public_id: string
  status: 'processing' | 'completed' | 'failed'
}

// POST /processes - Create Process（源文件以 public_id 标识，禁止任何数字转换）
export async function createProcess(payload: {
  file_public_id: FilePublicId
  algorithms: Record<string, unknown>
}): Promise<CreatedProcess> {
  return unwrap(auth_api.post<CreatedProcess>('/processes', payload))
}

// POST /processes/raw-convert - 一键 Zarr 可视化（无需配置预处理参数）
export async function rawConvertProcess(publicId: FilePublicId): Promise<CreatedProcess> {
  return unwrap(
    auth_api.post<CreatedProcess>('/processes/raw-convert', { file_public_id: publicId }),
  )
}

// POST /processes/mine?page=&size= - List my processes (paginated, fuzzy filter)
// RunFilter body 必填（后端 breaking change：不发 body 会 422），不筛选时也要发 {}
export interface ProcessRunFilter {
  /** 对源文件名模糊匹配（LIKE %xxx%） */
  filename?: string
  /** 对算法参数 params_json 模糊匹配（直转 run 的 __RAW_CONVERT__ 标记也参与匹配） */
  params?: string
}

// 后端返回 { data: [...], meta: { current_page, total_pages, total_records } }，偶尔是纯数组
export async function listMyProcesses(
  page = 1,
  size = 10,
  filter: ProcessRunFilter = {},
  signal?: AbortSignal,
): Promise<Page<ProcessItem>> {
  const params = { page, size }
  return toPage<ProcessItem>(
    await unwrap(auth_api.post('/processes/mine', filter, { params, signal })),
  )
}

// GET /stats/processing - Processing statistics for current user
export async function getProcessingStats(): Promise<ProcessingStats> {
  return unwrap(auth_api.get('/stats/processing'))
}

/** 新建分析入口的配额上限：非直转任务达到此数量后禁止再创建 */
export const ANALYSIS_LIMIT = 5

const QUOTA_PAGE_SIZE = 100

/**
 * 统计当前用户的非直转处理任务数量（所有状态都计入，直转任务排除）。
 *
 * /processes/mine 返回全部状态的任务记录，processing 也在其中；逐条判断 params_json
 * 是否为直转标记即可。后端没有「排除直转」的服务端过滤条件，只能按页取回再本地过滤。
 * 调用方只需要判断是否达到上限，所以累计到 limit 即提前返回（返回值封顶为 limit），
 * 避免为精确总数翻完所有页。单页大小只是请求值，翻页以响应 meta.total_pages 为准。
 */
export async function countNonDirectProcesses(limit = ANALYSIS_LIMIT): Promise<number> {
  let count = 0
  let page = 1
  let totalPages = 1

  do {
    const result = await listMyProcesses(page, QUOTA_PAGE_SIZE, {})
    totalPages = result.meta.total_pages

    for (const process of result.data) {
      if (!isDirectRun(process.params_json)) count += 1
    }

    if (count >= limit) return limit
    page += 1
  } while (page <= totalPages)

  return count
}

// DELETE /processes/{public_id} - Delete a process/result
export async function deleteProcess(runPublicId: string) {
  return unwrap(auth_api.delete(`/processes/${runPublicId}`))
}
