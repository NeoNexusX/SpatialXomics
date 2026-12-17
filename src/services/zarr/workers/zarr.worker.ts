import { execute, type Job, type WorkerMessage } from './jobs'

let cells: Int32Array | undefined

function resolveJob(data: WorkerMessage): Job {
  if (data.kind !== 'map') return data
  cells = data.cells ?? cells
  if (!cells) throw new Error('Missing worker spatial index')
  return { ...data, cells }
}

self.onmessage = async ({ data }: MessageEvent<WorkerMessage>) => {
  try {
    const result = await execute(resolveJob(data))
    const buffers = ArrayBuffer.isView(result)
      ? [result.buffer]
      : Array.isArray(result)
        ? result.flatMap((a) => [a.sum.buffer, a.count.buffer, a.last.buffer])
        : [result.table.buffer, result.acquired.buffer, result.pixelToCell.buffer]
    self.postMessage({ result }, { transfer: buffers })
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
