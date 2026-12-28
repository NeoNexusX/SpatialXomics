import { readInstrument } from '../constants/instruments'
import type { File, FilePublicResponse } from '@/features/datasets/types/dataset'

const DISPLAY_EXTENSIONS = ['.zip', '.imzml', '.ibd', '.mzml', '.csv']

function stripKnownExtension(filename: string): string {
  const lower = filename.toLowerCase()
  for (const ext of DISPLAY_EXTENSIONS) {
    if (lower.endsWith(ext)) return filename.slice(0, -ext.length)
  }
  return filename
}

/** Convert a backend file record into the frontend `File` shape. */
export function mapItemToDataset(item: FilePublicResponse): File {
  return {
    publicId: item.public_id,
    // 预览图目录：后端确认 OSS 目录非空才写入；空值 = 未生成，前端直接占位图
    imagePath: item.image_path || null,
    // Display name without extension
    name: stripKnownExtension(item.filename || item.public_id),

    // Raw / filename
    filename: item.filename || '',
    fileType: item.file_type || '',

    // Biological
    organism: item.organism || '',
    organismPart: item.organism_part || '',
    condition: item.condition || '',

    // Sample processing
    sampleGrowthConditions: item.sample_growth_conditions || '',
    sampleStabilization: item.sample_stabilization || '',
    tissueModification: item.tissue_modification || '',
    ethicsApprovalNumber: item.ethics_approval_number || '',

    // MALDI
    maldiMatrix: item.maldi_matrix || '',
    maldiMatrixApplication: item.maldi_matrix_application || '',
    solvent: item.solvent || '',

    // Experiment / instrument
    experimentType: item.experiment_type || '',

    // MS Analysis
    polarity: item.polarity || '',
    ionSource: item.ionisation_source || '',
    ...readInstrument(item.instrument_model, item.analyzer),
    // 后端用 0 表示没填
    pixelSizeHorizontal: item.pixel_size_horizontal || undefined,
    pixelSizeVertical: item.pixel_size_vertical || undefined,
    resolvingPower: item.resolving_power || undefined,
    mz: item.mz || undefined,

    // Technical
    sizeBytes: item.size ?? undefined,

    // Submission info
    submitTime: item.uploaded_at || '',
    submitter: item.first_uploaded_by || '',

    status: item.status || 'uploading',
    isPublic: !!item.is_public,

    // Visualization / Zarr
    defaultRunPublicId: item.default_run_public_id ?? null,

    spectrumMode: item.spectrum_mode || '',
    storageMode: item.storage_mode || '',
  }
}
