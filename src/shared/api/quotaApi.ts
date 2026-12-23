import { auth_api } from '@/shared/api/httpClient'
import { unwrap } from '@/shared/api/response'
import type { UserQuota } from '@/shared/types/quota'

export async function getUserQuota(signal?: AbortSignal): Promise<UserQuota> {
  return unwrap(auth_api.get('/users/quota', { signal }))
}
