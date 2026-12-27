import { api, auth_api, extractBackendError } from '@/shared/api/httpClient'
import { toPage, unwrap, type Page } from '@/shared/api/response'
import { httpStatus } from '@/shared/utils/httpStatus'
import { mapCollectionDetail, mapCollectionSummary } from '../mappers/collectionMapper'
import { t } from '@/i18n'
import type {
  CollectionCreatePayload,
  CollectionDetail,
  CollectionPatchPayload,
  CollectionSummary,
} from '../types/collection'

/** 集合接口。返回值已转成前端类型；除公开页外都要登录 */

/**
 * 给用户看的失败原因。422 的说明是 Pydantic 的英文技术信息（还不带字段名），
 * 换成一句本地化提示，原文进控制台；能提前拦住的校验由前端在表单里做掉。
 */
export function collectionErrorMessage(error: unknown, fallback: string): string {
  const message = extractBackendError(error, fallback)
  if (httpStatus(error) !== 422) return message
  console.error('[collections] 422 validation rejected:', message)
  return t('collections.validation.requestInvalid')
}

/**
 * 列表筛选条件，不筛选也要发 {}（后端对缺失 body 返回 422）。值可以是单个或数组（数组取并集）：
 * name、title、journal_name、owner_username 模糊匹配，其余字段是「集合内包含该值」。
 */
export type CollectionListFilters = Record<string, unknown>

async function listPage(
  path: string,
  page: number,
  size: number,
  filters: CollectionListFilters,
): Promise<Page<CollectionSummary>> {
  const body = await unwrap(auth_api.post(path, filters, { params: { page, size } }))
  const { data, meta } = toPage<unknown>(body)
  return { meta, data: data.map(mapCollectionSummary) }
}

/** 当前用户的集合，按更新时间倒序 */
export function listCollections(page: number, size: number, filters: CollectionListFilters = {}) {
  return listPage('/collections/list', page, size, filters)
}

/** 全部用户的集合，用于「浏览全部」 */
export function listAllCollections(page: number, size: number, filters: CollectionListFilters = {}) {
  return listPage('/collections/list_all', page, size, filters)
}

/** 创建、修改、加成员、调序都返回完整详情 */
const toDetail = (request: Promise<{ data: unknown }>): Promise<CollectionDetail> =>
  unwrap(request).then(mapCollectionDetail)

/** file_public_ids 的顺序就是成员顺序 */
export function createCollection(payload: CollectionCreatePayload) {
  return toDetail(auth_api.post('/collections', payload))
}

/** 部分更新元数据，只改请求里出现的字段 */
export function updateCollection(publicId: string, patch: CollectionPatchPayload) {
  return toDetail(auth_api.patch(`/collections/${publicId}`, patch))
}

/** 删除集合，不动成员文件 */
export async function deleteCollection(publicId: string): Promise<void> {
  await auth_api.delete(`/collections/${publicId}`)
}

/** 追加到末尾；已在集合里的跳过 */
export function addMembers(publicId: string, filePublicIds: string[]) {
  return toDetail(
    auth_api.post(`/collections/${publicId}/members`, { file_public_ids: filePublicIds }),
  )
}

/** 返回实际移除的和本来就不在集合里的 */
export function removeMembers(publicId: string, filePublicIds: string[]) {
  return unwrap(
    auth_api.delete<{ removed: string[]; skipped: string[] }>(`/collections/${publicId}/members`, {
      data: { file_public_ids: filePublicIds },
    }),
  )
}

/** 重写整个顺序：数组必须恰好是当前全部成员，否则 409 */
export function reorderMembers(publicId: string, filePublicIds: string[]) {
  return toDetail(
    auth_api.patch(`/collections/${publicId}/members/order`, { file_public_ids: filePublicIds }),
  )
}

/** 详情页携带登录态以获取 is_owner，列表预览封面时保持匿名。 */
export function getPublicCollection(publicId: string, { withAuth = false } = {}) {
  const client = withAuth ? auth_api : api
  return toDetail(client.get(`/collections/public/${publicId}`))
}
