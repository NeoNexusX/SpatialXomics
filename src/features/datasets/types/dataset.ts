/** 文件对外标识：后端 16 位字符串 public_id（前后端成对迁移，前端不再消费自增数字 file_id） */
export type FilePublicId = string

export interface File {
  publicId: FilePublicId
  /** OSS 预览图目录（后端 image_path，相对 key）；null = 预览图未生成或生成失败 */
  imagePath: string | null
  // Display name without extension
  name: string

  // Basic metadata
  filename: string // original filename
  fileType?: string // file_type
  experimentType?: string // experiment_type

  // Biological
  organism?: string
  organismPart?: string
  condition?: string

  // Sample processing
  sampleGrowthConditions?: string
  sampleStabilization?: string
  tissueModification?: string
  ethicsApprovalNumber?: string

  // MALDI related
  maldiMatrix?: string
  maldiMatrixApplication?: string
  solvent?: string

  // Technical
  sizeBytes?: number

  // Experiment / instrument
  instrumentModel?: string
  polarity?: string
  ionSource?: string
  analyzer?: string
  pixelSizeHorizontal?: number
  pixelSizeVertical?: number
  resolvingPower?: number

  // MS acquisition
  spectrumMode?: string // 'profile' | 'centroid'
  storageMode?: string // 'continuous' | 'processed'
  mz?: number // target m/z for resolving power

  // Submission info
  submitTime: string // ISO string
  submitter: string

  status: string // 'uploading' | 'completed' | 'failed' - from backend
  isPublic: boolean

  // Visualization / Zarr
  defaultRunPublicId?: string | null // 关联的可视化任务 public_id
}

// ── API response types (separated from api/datasetApi.ts) ──

// GET /files/{public_id}/download_raw - CDN links for imzML + ibd (login required), zero polling
export interface DownloadRawEntry {
  filename: string
  url: string
  size: number
}

export interface DownloadRawResponse {
  files: DownloadRawEntry[]
}

type Text = string | null

/**
 * 后端的文件记录（FilePublic），列表、详情和集合成员都是它；缺的字段由 datasetMapper 补默认值。
 * 数值字段不可为空，0 表示没填。
 */
export interface FilePublicResponse {
  public_id: string
  filename?: Text
  file_type?: Text
  size?: number | null
  status?: Text
  is_public?: boolean
  image_path?: Text
  default_run_public_id?: string | null
  uploaded_at?: Text
  first_uploaded_by?: Text
  experiment_type?: Text
  organism?: Text
  organism_part?: Text
  condition?: Text
  sample_growth_conditions?: Text
  sample_stabilization?: Text
  tissue_modification?: Text
  ethics_approval_number?: Text
  maldi_matrix?: Text
  maldi_matrix_application?: Text
  solvent?: Text
  polarity?: Text
  ionisation_source?: Text
  instrument_model?: Text
  analyzer?: Text
  pixel_size_horizontal?: number
  pixel_size_vertical?: number
  resolving_power?: number
  mz?: number
  spectrum_mode?: Text
  storage_mode?: Text
}

// POST /processes/mine 列表里的一条处理记录
export interface ProcessItem {
  public_id: string
  status: string
  params_json: string
  /** 源文件对外标识（16 位字符串 public_id），后端字段 source_file_public_id */
  source_file_public_id: string
  error_message: string | null
  created_at: string
  started_at: string | null
  finished_at: string | null
  filename?: string
}

// GET /stats/processing - Processing statistics for current user
export interface ProcessingStats {
  processing: number
  completed: number
  failed: number
}
