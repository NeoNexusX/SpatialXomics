/**
 * Region masks as files. The chosen regions are merged into one H×W raster,
 * 1 = inside any of them.
 *
 *   .npz: what np.savez writes. `mask` is uint8 (H, W); `meta` is JSON as uint8,
 *         read with json.loads(d['meta'].tobytes())
 *   .csv: `#` header lines, then one 0/1 row per raster line. np.loadtxt and
 *         pd.read_csv(comment='#') skip the header
 *
 * Both carry the dataset name, the shape, the pixel size and a SHA-256 over the
 * row-major 0/1 bytes, so an import can tell whether a mask is unchanged and
 * belongs to this dataset.
 */

import { sha256 } from 'hash-wasm'
import { downloadBlob } from '@/shared/utils/download'

export type ExportFormat = 'npz' | 'csv'

type Shape = readonly [height: number, width: number]

/** A row-major 0/1 raster. */
interface Raster {
  data: Uint8Array<ArrayBuffer>
  shape: Shape
}

export interface MaskExportMeta {
  datasetName: string
  /** Raw horizontal/vertical pixel size in µm; null when the dataset has none. */
  pixelSizeUm: { x: number; y: number } | null
}

/** The metadata inside every file. */
export interface EmbeddedMaskMeta extends MaskExportMeta {
  formatVersion: 1
  shape: Shape
  sha256: string
}

/** What a picked file holds; `importMask` checks it. */
interface MaskFile {
  data: Uint8Array<ArrayBuffer>
  shape: number[]
  meta?: { datasetName?: unknown; shape?: unknown; sha256?: unknown } | null
}

// ---- .npz ----

/** `\x93NUMPY`, format version 1.0. */
const NPY_MAGIC = Uint8Array.of(0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0)

/** `data` as a .npy file: uint8, row-major. */
function writeNpy(data: Uint8Array, shape: readonly number[]): Uint8Array<ArrayBuffer> {
  // A Python tuple: (H, W), or (N,) for one dimension.
  const dims = shape.length === 1 ? `${shape[0]},` : shape.join(', ')
  const dict = `{'descr': '|u1', 'fortran_order': False, 'shape': (${dims}), }`
  // The header follows 10 bytes of magic and length; padding puts the data on a multiple of 64.
  const headerLength = Math.ceil((10 + dict.length + 1) / 64) * 64 - 10
  const out = new Uint8Array(10 + headerLength + data.length)
  out.set(NPY_MAGIC)
  new DataView(out.buffer).setUint16(8, headerLength, true)
  out.set(new TextEncoder().encode(`${dict.padEnd(headerLength - 1)}\n`), 10)
  out.set(data, 10 + headerLength)
  return out
}

function readNpy(bytes: Uint8Array): MaskFile {
  if (!NPY_MAGIC.every((byte, i) => bytes[i] === byte)) throw new Error('unsupported NumPy file')
  const start = 10 + new DataView(bytes.buffer, bytes.byteOffset).getUint16(8, true)
  const header = new TextDecoder().decode(bytes.subarray(10, start))
  if (!/'descr':\s*'\|?[ub]1'/.test(header) || !/'fortran_order':\s*False/.test(header))
    throw new Error('the mask must be a row-major uint8 or bool array')
  const dims = /'shape':\s*\(([^)]*)\)/.exec(header)?.[1] ?? ''
  const shape = (dims.match(/\d+/g) ?? []).map(Number)
  const size = shape.reduce((a, b) => a * b, 1)
  return { data: bytes.slice(start, start + size), shape }
}

async function writeNpz(data: Uint8Array, meta: EmbeddedMaskMeta) {
  const { strToU8, zipSync } = await import('fflate')
  const json = strToU8(JSON.stringify(meta))
  return zipSync(
    { 'mask.npy': writeNpy(data, meta.shape), 'meta.npy': writeNpy(json, [json.length]) },
    // np.savez does not compress either. The fixed date keeps equal masks byte-identical.
    { level: 0, mtime: new Date(1980, 0, 1) },
  )
}

async function readNpz(bytes: Uint8Array): Promise<MaskFile> {
  const { strFromU8, unzipSync } = await import('fflate')
  const files = Object.entries(unzipSync(bytes))
  const find = (name: string) => files.find(([path]) => path.endsWith(name))?.[1]
  const mask = find('mask.npy')
  if (!mask) throw new Error('mask.npy is missing')
  const meta = find('meta.npy')
  return { ...readNpy(mask), meta: meta && JSON.parse(strFromU8(readNpy(meta).data)) }
}

// ---- .csv ----

function writeCsv(data: Uint8Array, meta: EmbeddedMaskMeta) {
  const [height, width] = meta.shape
  const { pixelSizeUm } = meta
  const lines = [
    `# datasetName: ${meta.datasetName}`,
    `# shape: ${height},${width}`,
    ...(pixelSizeUm ? [`# pixelSizeUm: ${pixelSizeUm.x},${pixelSizeUm.y}`] : []),
    `# sha256: ${meta.sha256}`,
  ]
  for (let row = 0; row < height; row++)
    lines.push(data.subarray(row * width, (row + 1) * width).join(','))
  return new TextEncoder().encode(lines.join('\n'))
}

function readCsv(text: string): MaskFile {
  const meta: Record<string, string> = {}
  const rows: number[][] = []
  for (const line of text.split(/\r?\n/).map((raw) => raw.trim())) {
    const [, key, value] = /^#\s*(\w+):\s*(.*)$/.exec(line) ?? []
    if (key) meta[key] = value!
    else if (line && !line.startsWith('#')) rows.push(line.split(/[\s,]+/).map(Number))
  }
  return { data: Uint8Array.from(rows.flat()), shape: [rows.length, rows[0]?.length ?? 0], meta }
}

// ---- export and import ----

/** The file without the download: hash the pixels and assemble the bytes. */
export async function buildMaskExport(
  { data, shape }: Raster,
  format: ExportFormat,
  { datasetName, pixelSizeUm }: MaskExportMeta,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; filename: string; mime: string }> {
  const meta: EmbeddedMaskMeta = {
    formatVersion: 1,
    datasetName,
    shape,
    pixelSizeUm,
    sha256: await sha256(data),
  }
  const prefix = datasetName && `${datasetName.replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 60)}_`
  return format === 'npz'
    ? {
        bytes: await writeNpz(data, meta),
        filename: `${prefix}mask.npz`,
        mime: 'application/octet-stream',
      }
    : { bytes: writeCsv(data, meta), filename: `${prefix}mask.csv`, mime: 'text/csv' }
}

export async function exportMask(
  mask: Raster,
  format: ExportFormat,
  meta: MaskExportMeta,
): Promise<void> {
  const { bytes, filename, mime } = await buildMaskExport(mask, format, meta)
  downloadBlob(new Blob([bytes], { type: mime }), filename)
}

/** The pixels of an exported mask. Throws when it was changed or belongs to another image. */
export async function importMask(
  file: File,
  expected: { shape: Shape; datasetName: string },
): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const { data, shape, meta } = /\.npz$/i.test(file.name)
    ? await readNpz(bytes)
    : readCsv(new TextDecoder().decode(bytes))

  if (!meta?.sha256)
    throw new Error('no SHA-256 found; only masks exported from SpatialXomics can be imported')
  if (String(shape) !== String(expected.shape))
    throw new Error(`shape ${shape.join('×')} does not match image ${expected.shape.join('×')}`)
  // As text: the shape is a list in the .npz and "H,W" in the .csv header.
  if (String(meta.shape) !== String(shape) || (await sha256(data)) !== meta.sha256)
    throw new Error('the mask was changed after its export (SHA-256 mismatch)')
  if (data.some((value) => value > 1)) throw new Error('the mask must contain only 0 and 1')
  if (expected.datasetName && meta.datasetName && meta.datasetName !== expected.datasetName)
    throw new Error(
      `dataset “${meta.datasetName}” does not match current dataset “${expected.datasetName}”`,
    )
  return data
}
