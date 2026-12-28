/**
 * UMAP / KMeans clustering backend API.
 *
 * Backend endpoint:
 *   POST /processes/{public_id}/clustering
 *
 * The frontend treats POST as create-or-fetch for the backend UMAP task and
 * reuses it as a status check while processing. KMeans itself runs locally in
 * the browser. The UI treats a successful UMAP Zarr load as the final
 * readiness gate and stops POST polling on completed/failed.
 */

import { auth_api } from '@/shared/api/httpClient'
import { unwrap } from '@/shared/api/response'
import type { ClusteringTaskResponse } from '../types/clustering'

/**
 * Create-or-fetch the backend UMAP task for a run. While it is processing the
 * caller may invoke this again and inspect `clustering_status`.
 */
export async function createClustering(
  runPublicId: string,
  signal?: AbortSignal,
): Promise<ClusteringTaskResponse> {
  const data = await unwrap(
    auth_api.post<ClusteringTaskResponse>(`/processes/${runPublicId}/clustering`, undefined, {
      signal,
    }),
  )
  if (data?.public_id !== runPublicId) {
    throw new Error('[clusteringApi] invalid clustering response: mismatched public_id')
  }
  return data
}
