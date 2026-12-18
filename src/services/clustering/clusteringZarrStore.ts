/**
 * On-demand reader for the UMAP clustering data embedded in a run's zarr.
 *
 * Since the backend clustering update,
 * clustering results are written back into the run's own zarr — there is no
 * separate clustering zarr anymore. The UMAP group lives at `analysis/umap`:
 *
 *     <root>/analysis/umap/coordinates/      - (n, 2) uint32, tissue-pixel (x, y)
 *     <root>/analysis/umap/scaled_embedding/ - (n, 3) float32, 3D UMAP in [0, 1]
 *
 * The backend analysis pipeline only runs the first two steps (UMAP reduction
 * + scaling); the third step — mapping the embedding onto the tissue grid —
 * is done here: every tissue pixel takes round(scaled_embedding * 255) as its
 * RGB. Grid dims come from the root zarr's `spatial_shape` (never derived
 * from coordinate maxima, so missing edge rows/columns can't shrink the grid).
 *
 * `coordinates` + `scaled_embedding` are the raw embedding (one 3D vector per
 * tissue pixel) — the input both for the rasterization here and for the local
 * KMeans. The synthesized RGB image drives the overlay; background pixels
 * (0,0,0) are treated as transparent by the caller. No backend kmeans arrays
 * are fetched — KMeans is computed locally in the browser.
 *
 * Reads go through the run's shared ZarrReader (same request queue and caches
 * as the main data).
 */

import type { ZarrConfig } from '@/shared/config/zarr'
import {
  acquireZarrReader,
  releaseZarrReader,
  type ZarrArray,
  type ZarrReader,
} from '../zarr/zarrReader'
import type { RootAttrs } from '../zarr/types/zarr'
import type { ClusteringImage, UmapData, UmapEmbedding } from './types/clustering'

/** Path of the UMAP group inside the run's zarr. */
const UMAP_GROUP = 'analysis/umap'

export class ClusteringZarrStore {
  private readonly reader: ZarrReader
  private _disposed = false
  private readonly lifetime = new AbortController()
  private readonly readOptions = { signal: this.lifetime.signal, priority: 'background' } as const
  /** Root spatial_shape ([height, width]) - grid for embedding rasterization. */
  private spatialShape: [number, number] | null = null

  constructor(zarrUrl: string, config?: ZarrConfig) {
    this.reader = acquireZarrReader(zarrUrl, { config })
  }

  dispose(): void {
    if (this._disposed) return
    this._disposed = true
    this.lifetime.abort()
    releaseZarrReader(this.reader)
  }

  /**
   * Read the UMAP group zarr.json (validate v3 group) and the run zarr's root
   * `spatial_shape` (the grid the embedding rasterizes onto).
   */
  async init(): Promise<void> {
    const [group, root] = await Promise.all([
      this.reader.group(UMAP_GROUP, this.readOptions),
      this.reader.group('', this.readOptions),
    ])
    if (!group) throw new Error(`[ClusteringZarrStore] ${UMAP_GROUP} group not found`)
    const attrs = root?.attrs as unknown as RootAttrs | undefined
    if (!attrs?.spatial_shape) {
      throw new Error('[ClusteringZarrStore] root zarr.json missing spatial_shape')
    }
    this.spatialShape = attrs.spatial_shape
  }

  /**
   * Load the full UMAP result: the raw embedding (`coordinates` +
   * `scaled_embedding`) plus the rasterized (H, W, 3) image synthesized from
   * it on the tissue grid. The embedding arrays are mandatory - a group
   * without them is not a valid clustering result.
   */
  async loadUmap(): Promise<UmapData> {
    const embedding = await this.loadUmapEmbedding()
    if (!embedding) {
      throw new Error(`[ClusteringZarrStore] ${UMAP_GROUP} is missing coordinates/scaled_embedding`)
    }
    return { image: this.rasterizeEmbedding(embedding), embedding }
  }

  /**
   * Rasterize the raw embedding onto the tissue grid: every tissue pixel takes
   * round(scaled_embedding * 255) as RGB, everything else stays (0,0,0)
   * background. Grid dims come from the run zarr's root `spatial_shape`
   * (never derived from coordinate maxima, so missing edge rows/columns can't
   * shrink the grid).
   *
   * NOTE on coordinates: the analysis group's `coordinates` are 0-based — the
   * analysis library normalizes before writing — so unlike the main zarr's
   * axes/coordinates, the root `coordinate_base` is NOT subtracted here.
   */
  private rasterizeEmbedding(emb: UmapEmbedding): ClusteringImage {
    if (!this.spatialShape) throw new Error('[ClusteringZarrStore] call init() first')
    const [height, width] = this.spatialShape
    const { coordinates, scaledEmbedding, count } = emb
    const data = new Uint8Array(width * height * 3)
    for (let i = 0; i < count; i++) {
      const col = coordinates[i * 2]!
      const row = coordinates[i * 2 + 1]!
      if (col < 0 || col >= width || row < 0 || row >= height) continue
      const off = (row * width + col) * 3
      data[off] = Math.round(scaledEmbedding[i * 3]! * 255)
      data[off + 1] = Math.round(scaledEmbedding[i * 3 + 1]! * 255)
      data[off + 2] = Math.round(scaledEmbedding[i * 3 + 2]! * 255)
    }
    return { data, height, width, channels: 3 }
  }

  /**
   * Read `coordinates` (uint32[n, 2]) + `scaled_embedding` (float32[n, 3]).
   * Returns null when `coordinates` is absent — i.e. the run's zarr has no
   * clustering result (task never run / still computing), which the caller
   * surfaces as "not available yet" rather than a hard error.
   */
  private async loadUmapEmbedding(): Promise<UmapEmbedding | null> {
    const coordArray = await this.reader.array(`${UMAP_GROUP}/coordinates`, {
      ...this.readOptions,
      strict: true,
    })
    if (!coordArray) return null
    this.expectShape(coordArray, 'coordinates', 'uint32', 2)
    const embArray = await this.reader.requireArray(`${UMAP_GROUP}/scaled_embedding`, {
      ...this.readOptions,
      strict: true,
    })
    this.expectShape(embArray, 'scaled_embedding', 'float32', 3)
    const count = coordArray.shape[0]!
    if (embArray.shape[0] !== count) {
      throw new Error(
        `[ClusteringZarrStore] coordinates/scaled_embedding row count mismatch: ${count} vs ${embArray.shape[0]}`,
      )
    }
    const [coordinates, scaledEmbedding] = await Promise.all([
      this.reader.readAll(coordArray, this.readOptions).then((whole) => whole.data as Uint32Array),
      this.reader.readAll(embArray, this.readOptions).then((whole) => whole.data as Float32Array),
    ])
    return { coordinates, scaledEmbedding, count }
  }

  private expectShape(arr: ZarrArray, name: string, dtype: string, columns: number): void {
    if (arr.dtype !== dtype || arr.shape.length !== 2 || arr.shape[1] !== columns) {
      throw new Error(
        `[ClusteringZarrStore] ${name}: expected (n, ${columns}) ${dtype}, got (${arr.shape.join(', ')}) ${arr.dtype}`,
      )
    }
  }
}
