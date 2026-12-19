import { ZSTDDecoder } from 'zstddec'
import { buildSpatialIndex, type SpatialIndex } from '../spatialIndex'
import { accumulate, type RegionBatch, type Bins } from './regionKernel'

export type Job =
  | { kind: 'decode'; bytes: Uint8Array }
  | { kind: 'index'; coords: Uint32Array; height: number; width: number; base: number }
  | { kind: 'map'; values: Float32Array | Float64Array; cells: Int32Array; size: number }
  | { kind: 'sum'; sum: Float32Array; slices: Float32Array[] }
  | ({ kind: 'region' } & RegionBatch)

// A worker already holding this run's spatial index only needs new values.
type MapJob = Extract<Job, { kind: 'map' }>
export type WorkerMessage = Exclude<Job, MapJob> | (Omit<MapJob, 'cells'> & { cells?: Int32Array })

export interface Results {
  decode: Uint8Array
  index: SpatialIndex
  map: Float32Array
  sum: Float32Array
  region: Bins[]
}

let decoder: Promise<ZSTDDecoder> | undefined
export async function execute(job: Job): Promise<Results[keyof Results]> {
  switch (job.kind) {
    case 'decode': {
      if (!decoder) {
        const instance = new ZSTDDecoder()
        decoder = instance.init().then(() => instance)
      }
      return (await decoder).decode(job.bytes)
    }
    case 'index':
      return buildSpatialIndex(job.coords, job.height, job.width, job.base)
    case 'map': {
      const out = new Float32Array(job.size)
      for (let i = 0; i < job.cells.length; i++) {
        const cell = job.cells[i]!
        if (cell >= 0) out[cell] = job.values[i]!
      }
      return out
    }
    case 'sum':
      for (const slice of job.slices) {
        for (let i = 0; i < slice.length; i++) job.sum[i]! += slice[i]!
      }
      return job.sum
    case 'region':
      return accumulate(job)
  }
}
