/**
 * Reads the UMAP result embedded in a run's own zarr:
 *
 *   analysis/umap/coordinates       (n, 2) uint32   tissue pixel (x, y), 0-based
 *   analysis/umap/scaled_embedding  (n, 3) float32  3D UMAP scaled to [0, 1]
 *
 * The backend reduces and scales; placing the embedding on the tissue grid happens
 * here. The grid comes from the root `spatial_shape`, never from the coordinate
 * maxima, so missing edge rows or columns cannot shrink it.
 */
import type { ZarrConfig } from '@/shared/config/zarr'
import {
  acquireZarrReader,
  releaseZarrReader,
  type ReadOptions,
  type ZarrArray,
  type ZarrReader,
} from '../zarr/zarrReader'
import type { RootAttrs } from '../zarr/types/zarr'
import type { UmapData, UmapEmbedding } from './types/clustering'

const UMAP_GROUP = 'analysis/umap'

/** Rejects when the run has no UMAP result yet. */
export async function loadUmap(
  zarrUrl: string,
  options: { signal?: AbortSignal; config?: ZarrConfig } = {},
): Promise<UmapData> {
  // The run's shared reader: same request queue and caches as the main data.
  const reader = acquireZarrReader(zarrUrl, { config: options.config })
  const read: ReadOptions = { signal: options.signal, priority: 'background' }
  try {
    const [group, root] = await Promise.all([
      reader.group(UMAP_GROUP, read),
      reader.group('', read),
    ])
    if (!group) throw new Error(`[umap] ${UMAP_GROUP} group not found`)
    const attrs = root?.attrs as unknown as RootAttrs | undefined
    if (!attrs?.spatial_shape) throw new Error('[umap] root zarr.json missing spatial_shape')
    return rasterize(await readEmbedding(reader, read), attrs.spatial_shape)
  } finally {
    releaseZarrReader(reader)
  }
}

async function readEmbedding(reader: ZarrReader, read: ReadOptions): Promise<UmapEmbedding> {
  const strict = { ...read, strict: true }
  const coordArray = await reader.requireArray(`${UMAP_GROUP}/coordinates`, strict)
  const embArray = await reader.requireArray(`${UMAP_GROUP}/scaled_embedding`, strict)
  expectShape(coordArray, 'uint32', 2)
  expectShape(embArray, 'float32', 3)
  const count = coordArray.shape[0]!
  if (embArray.shape[0] !== count) {
    throw new Error(
      `[umap] coordinates and scaled_embedding differ in length: ${count} vs ${embArray.shape[0]}`,
    )
  }
  const [coordinates, scaledEmbedding] = await Promise.all([
    reader.readAll(coordArray, read).then((whole) => whole.data as Uint32Array),
    reader.readAll(embArray, read).then((whole) => whole.data as Float32Array),
  ])
  return { coordinates, scaledEmbedding, count }
}

function expectShape(arr: ZarrArray, dtype: string, columns: number): void {
  if (arr.dtype !== dtype || arr.shape.length !== 2 || arr.shape[1] !== columns) {
    throw new Error(
      `[umap] ${arr.path}: expected (n, ${columns}) ${dtype}, got (${arr.shape.join(', ')}) ${arr.dtype}`,
    )
  }
}

/** Every tissue pixel takes round(scaled_embedding * 255) as its RGB. */
function rasterize(embedding: UmapEmbedding, shape: RootAttrs['spatial_shape']): UmapData {
  const [height, width] = shape
  const { coordinates, scaledEmbedding, count } = embedding
  const rgb = new Uint8Array(width * height * 3)
  const occupancy = new Uint8Array(width * height)
  for (let i = 0; i < count; i++) {
    const col = coordinates[i * 2]!
    const row = coordinates[i * 2 + 1]!
    if (col >= width || row >= height) continue
    const pixel = row * width + col
    occupancy[pixel] = 1
    rgb[pixel * 3] = Math.round(scaledEmbedding[i * 3]! * 255)
    rgb[pixel * 3 + 1] = Math.round(scaledEmbedding[i * 3 + 1]! * 255)
    rgb[pixel * 3 + 2] = Math.round(scaledEmbedding[i * 3 + 2]! * 255)
  }
  return { width, height, rgb, occupancy, embedding }
}
