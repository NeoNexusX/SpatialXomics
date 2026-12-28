import { readInstrument } from '@/features/datasets/constants/instruments'
import { mapItemToDataset } from '@/features/datasets/mappers/datasetMapper'
import { METADATA_FIELDS } from '../constants/metadataFields'
import { normalizeMetadataList } from '../utils/metadataPatch'
import type { CollectionDetail, CollectionMetadata, CollectionSummary } from '../types/collection'

/** 学术元数据平铺在响应顶层，按字段表挑出来 */
function toMetadata(raw: any): CollectionMetadata {
  const out: Record<string, unknown> = { name: '' }
  for (const { key, type } of METADATA_FIELDS) {
    if (raw[key] !== undefined)
      out[key] = type === 'list' ? normalizeMetadataList(raw[key]) : raw[key]
  }
  // 旧集合的仪器型号写在 analyzer 里，拆开
  if (!out.instrument_model && Array.isArray(out.analyzer)) {
    const entries = out.analyzer.map((value) => readInstrument(null, value))
    const models = entries.map((item) => item.instrumentModel).filter(Boolean)
    if (models.length) {
      out.instrument_model = [...new Set(models)]
      out.analyzer = [...new Set(entries.map((item) => item.analyzer))]
    }
  }
  return out as unknown as CollectionMetadata
}

/** 列表行；列表响应可能不带 members */
export function mapCollectionSummary(raw: any): CollectionSummary {
  return {
    name: raw.name || '',
    title: raw.title || null,
    description: raw.description ?? null,
    memberCount: raw.member_count ?? 0,
    totalSize: raw.total_size ?? 0,
    isOwner: raw.is_owner === true,
    ownerUsername: raw.owner_username || '',
    createdAt: raw.created_at ?? null,
    updatedAt: raw.updated_at ?? null,
    publicId: raw.public_id ?? '',
    journalName: raw.journal_name ?? null,
    publishTime: raw.publish_time ?? null,
    organism: normalizeMetadataList(raw.organism),
    organismPart: normalizeMetadataList(raw.organism_part),
    ionisationSource: normalizeMetadataList(raw.ionisation_source),
    doi: normalizeMetadataList(raw.doi),
    access: normalizeMetadataList(raw.access),
    members: raw.members?.map(mapItemToDataset),
  }
}

export function mapCollectionDetail(raw: any): CollectionDetail {
  const summary = mapCollectionSummary(raw)
  return { ...summary, metadata: toMetadata(raw), members: summary.members ?? [] }
}
