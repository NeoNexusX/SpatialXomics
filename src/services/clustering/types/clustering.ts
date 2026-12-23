/**
 * Backend UMAP task and locally consumed clustering data types.
 *
 * Backend endpoint:
 *   POST /processes/{run_id}/clustering
 */
export interface ClusteringTaskResponse {
  /** Clustering task id. */
  id: number
  /** Preprocessing parameters used to derive the feature matrix (JSON string). */
  params_json: string
  /** Backend task status. */
  status: string
  /** UMAP task status - 'completed' once the embedded UMAP result is ready. */
  clustering_status: string
  error_message: string | null
  /** ISO 8601 timestamp. */
  created_at: string
  /** ISO 8601 timestamp, null/absent until finished. */
  finished_at: string | null
  experiment_id: number
  /** 源文件对外标识（16 位字符串 public_id）。 */
  source_file_public_id: string
  user_id: number
  filename: string
}

/** Raw UMAP embedding, one 3D vector per tissue pixel. Also the input of the local KMeans. */
export interface UmapEmbedding {
  /** Tissue-pixel grid coordinates (x, y), 0-based: the root `coordinate_base` does not apply. */
  coordinates: Uint32Array
  /** 3D UMAP scaled to [0, 1], row-major. */
  scaledEmbedding: Float32Array
  /** Number of tissue pixels. */
  count: number
}

/** A loaded UMAP result: the embedding and its raster on the ion-image grid. */
export interface UmapData {
  width: number
  height: number
  /** Row-major (H × W × 3) uint8 raster. */
  rgb: Uint8Array
  /** 1 = the pixel holds an embedding point. A valid point can be black, so this decides the foreground. */
  occupancy: Uint8Array
  embedding: UmapEmbedding
}
