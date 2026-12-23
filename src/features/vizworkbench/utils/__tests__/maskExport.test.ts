import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { unzipSync } from 'fflate'
import {
  buildMaskExport,
  importMask,
  type EmbeddedMaskMeta,
  type ExportFormat,
  type MaskExportMeta,
} from '../maskExport'

/** A raster from rows of '0'/'1'. */
function maskOf(...rows: string[]) {
  return {
    data: Uint8Array.from(rows.join(''), Number),
    shape: [rows.length, rows[0]!.length] as const,
  }
}

const MASK = maskOf('010', '111')
const META: MaskExportMeta = { datasetName: 'colon_2024', pixelSizeUm: { x: 10, y: 10 } }
const EXPECTED = { shape: MASK.shape, datasetName: META.datasetName }

/** SHA-256 from node:crypto, not from hash-wasm that the module uses. */
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

/** Header text and data of a .npy file. */
function parseNpy(entry: Uint8Array) {
  expect(String.fromCharCode(...entry.subarray(0, 6))).toBe('\x93NUMPY')
  const headerLength = new DataView(entry.buffer, entry.byteOffset).getUint16(8, true)
  expect((10 + headerLength) % 64).toBe(0)
  return {
    dict: String.fromCharCode(...entry.subarray(10, 10 + headerLength)),
    data: entry.subarray(10 + headerLength),
  }
}

function npzMeta(bytes: Uint8Array) {
  const { data } = parseNpy(unzipSync(bytes)['meta.npy']!)
  return JSON.parse(new TextDecoder().decode(data)) as EmbeddedMaskMeta
}

const csvLines = (bytes: Uint8Array) => new TextDecoder().decode(bytes).split('\n')

async function exportedFile(format: ExportFormat, mask = MASK) {
  const { bytes, filename } = await buildMaskExport(mask, format, META)
  return new File([bytes], filename)
}

describe('buildMaskExport (.npz)', () => {
  it('holds the mask and its metadata as np.savez would write them', async () => {
    const { bytes, filename, mime } = await buildMaskExport(MASK, 'npz', META)
    expect(filename).toBe('colon_2024_mask.npz')
    expect(mime).toBe('application/octet-stream')

    const entries = unzipSync(bytes)
    expect(Object.keys(entries).sort()).toEqual(['mask.npy', 'meta.npy'])
    const mask = parseNpy(entries['mask.npy']!)
    expect(mask.dict).toMatch(
      /^\{'descr': '\|u1', 'fortran_order': False, 'shape': \(2, 3\), \} *\n$/,
    )
    expect([...mask.data]).toEqual([0, 1, 0, 1, 1, 1])
    expect(npzMeta(bytes)).toEqual({
      formatVersion: 1,
      datasetName: 'colon_2024',
      shape: [2, 3],
      pixelSizeUm: { x: 10, y: 10 },
      sha256: sha256(MASK.data),
    })
  })

  it('writes the same bytes for the same mask', async () => {
    const [a, b] = await Promise.all([
      buildMaskExport(MASK, 'npz', META),
      buildMaskExport(MASK, 'npz', META),
    ])
    expect(a.bytes).toEqual(b.bytes)
  })

  it('says null instead of a made-up pixel size', async () => {
    const { bytes } = await buildMaskExport(MASK, 'npz', { ...META, pixelSizeUm: null })
    expect(npzMeta(bytes).pixelSizeUm).toBeNull()
  })
})

describe('buildMaskExport (.csv)', () => {
  it('writes a # header that loadtxt/pandas skip, then 0/1 rows', async () => {
    const { bytes, filename, mime } = await buildMaskExport(MASK, 'csv', META)
    expect(filename).toBe('colon_2024_mask.csv')
    expect(mime).toBe('text/csv')
    expect(csvLines(bytes)).toEqual([
      '# datasetName: colon_2024',
      '# shape: 2,3',
      '# pixelSizeUm: 10,10',
      `# sha256: ${sha256(MASK.data)}`,
      '0,1,0',
      '1,1,1',
    ])
  })

  it('omits the pixelSizeUm line when unknown', async () => {
    const { bytes } = await buildMaskExport(MASK, 'csv', { ...META, pixelSizeUm: null })
    expect(csvLines(bytes).join()).not.toContain('pixelSizeUm')
  })
})

it.each([
  ['', 'mask.npz'],
  ['mouse brain/1', 'mouse_brain_1_mask.npz'],
  ['小鼠脑 1', '小鼠脑_1_mask.npz'],
])('names the file after the dataset "%s"', async (datasetName, filename) => {
  const exported = await buildMaskExport(MASK, 'npz', { ...META, datasetName })
  expect(exported.filename).toBe(filename)
})

describe('importMask', () => {
  it.each(['npz', 'csv'] as const)('reads an exported .%s back', async (format) => {
    const mask = await importMask(await exportedFile(format), EXPECTED)
    expect([...mask]).toEqual([0, 1, 0, 1, 1, 1])
  })

  it('refuses pixels that no longer match the embedded SHA-256', async () => {
    const { bytes, filename } = await buildMaskExport(MASK, 'csv', META)
    const text = new TextDecoder().decode(bytes).replace('1,1,1', '1,1,0')
    await expect(importMask(new File([text], filename), EXPECTED)).rejects.toThrow('SHA-256')
  })

  it('refuses a mask from another dataset or of another size', async () => {
    const file = await exportedFile('npz')
    await expect(importMask(file, { ...EXPECTED, datasetName: 'brain' })).rejects.toThrow(
      'does not match current dataset “brain”',
    )
    await expect(importMask(file, { ...EXPECTED, shape: [3, 2] })).rejects.toThrow(
      'shape 2×3 does not match image 3×2',
    )
  })

  it('refuses a file without the embedded metadata', async () => {
    const file = new File(['0,1,0\n1,1,1'], 'mine.csv')
    await expect(importMask(file, EXPECTED)).rejects.toThrow('only masks exported from')
  })
})
