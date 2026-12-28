import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createLockedAgent, text, toolCall, type LockedAgent } from '../../../__tests__/lockedAgent'
import {
  registerContextProviders,
  unregisterContextProviders,
} from '../../../bridge/analysisContext'
import type { AnnotationRow } from '../../../bridge/analysisTypes'
import { setAgentDataset } from '../../../bridge/datasetBinding'
import { pixelSpectrum, mzAxisRef, dataModeRef, ionDims } from '@/services/zarr/zarrSharedState'
import * as ionReader from '@/services/zarr/ionRead'
import * as rasters from '../../tool-ion-image/render'

const original = {
  pixel: pixelSpectrum.value,
  axis: mzAxisRef.value,
  mode: dataModeRef.value,
  dims: ionDims.value,
}
const plain = { withImage: false }
const tools = { fullTools: true, noScriptTools: true }
let harness: LockedAgent

beforeEach(() => {
  setAgentDataset('turn-page', true)
  localStorage.setItem(
    'assistant_connection',
    JSON.stringify({
      endpoint: 'anthropic',
      baseUrl: 'https://llm.test',
      apiKey: 'fake',
      model: 'm',
    }),
  )
})

afterEach(async () => {
  await harness?.dispose()
  pixelSpectrum.value = original.pixel
  mzAxisRef.value = original.axis
  dataModeRef.value = original.mode
  ionDims.value = original.dims
  unregisterContextProviders()
  localStorage.clear()
  vi.restoreAllMocks()
})

function response(call: number) {
  const messages = harness.calls[call]!.messages
  const last = messages[messages.length - 1]
  if (last?.role !== 'tool') throw new Error('Missing tool response')
  return last.content
}

function showPage(n: number) {
  const row: AnnotationRow = {
    id: n,
    rank: 1,
    name: 'compound-' + n,
    origin: null,
    candidates: [],
    formula: 'C6H12O6',
    adduct: '[M+H]+',
    theoMz: n * 100,
    obsMz: n * 100,
    errPpm: 0,
    intensity: 10,
    massScore: 1,
    adductFit: 1,
    chaos: null,
    spatialScore: null,
    totalScore: 1,
    q: null,
    siblings: [],
    samePeak: [],
  }
  pixelSpectrum.value = {
    pixelIndex: n,
    x: n,
    y: 1,
    mz: Float64Array.of(n * 100),
    intensity: Float32Array.of(45),
  }
  registerContextProviders({
    pageHeader: () => ({ datasetName: 'same', status: 'status-' + n }),
    annotations: () => ({
      count: 1,
      rows: () => [row],
      orderSignature: () => n,
      weights: { mass: n / 4, adduct: 0, spatial: 1 - n / 4 },
    }),
    kmeans: () => ({
      k: n + 1,
      clusters: [],
      selectedIds: [n],
      computing: false,
      visible: true,
      raster: null,
    }),
    umap: () => ({
      ready: n === 1,
      computing: n !== 1,
      visible: true,
      error: null,
      grid: { width: 2, height: 1 },
      raster: null,
    }),
    selectedIon: () => ({
      mz: n * 100,
      tolerance: n / 100,
      matrix: Float32Array.of(1, 2),
      width: 2,
      height: 1,
    }),
  })
}

it('isolates all page tools before the first await, including rank-derived images', async () => {
  mzAxisRef.value = Float64Array.of(100, 200)
  dataModeRef.value = 'continuous'
  ionDims.value = { width: 2, height: 1 }
  const read = vi.spyOn(ionReader, 'readIonImage').mockImplementation(async (index, tolerance) => ({
    index,
    tolerance,
    mz: mzAxisRef.value![index]!,
    matrix: Float32Array.of(10, 20),
  }))
  vi.spyOn(rasters, 'renderIonImages').mockImplementation(() => ({
    images: [
      {
        label: 'ion',
        width: 2,
        height: 1,
        mime: 'image/png',
        dataUrl:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      },
    ],
    description: 'rendered',
  }))
  showPage(1)
  harness = await createLockedAgent(
    [
      toolCall('get_page', plain),
      toolCall('get_pixel_spectrum', plain, 'pixel'),
      toolCall('get_kmeans', plain, 'k'),
      toolCall('get_umap', plain, 'u'),
      toolCall('get_annotation', { ranks: [1] }, 'lookup'),
      toolCall('get_annotation', { rankFrom: 1 }, 'rank'),
      toolCall('get_ion_image_by_ranks', { ranks: [1] }, 'image'),
      text('done'),
      toolCall('get_page', plain, 'next'),
      text('next'),
    ],
    tools,
  )
  const sent = harness.agent.send('Review the selection')
  showPage(2)
  expect(await sent).toBe(true)
  await harness.agent.whenIdle()
  expect(harness.agent.snapshot().error).toBeNull()
  expect(JSON.parse(response(1))).toMatchObject({
    header: { status: 'status-1' },
    ion: { mz: 100 },
    kmeans: { k: 2 },
    umap: { ready: true },
    annotation: { rows: [{ name: 'compound-1' }] },
  })
  expect(response(2)).toContain('pixel #1 (x=1, y=1)')
  expect(JSON.parse(response(3))).toMatchObject({ k: 2, selectedIds: [1] })
  expect(JSON.parse(response(4))).toMatchObject({ ready: true, computing: false })
  expect(response(5)).toContain('name: compound-1')
  expect(JSON.parse(response(6)).rows[0].name).toBe('compound-1')
  expect(read.mock.calls.map(([index, tolerance]) => [index, tolerance])).toEqual([[0, 0.01]])
  expect(response(7)).toContain('compound-1')
  await harness.agent.send('Review the new selection')
  await harness.agent.whenIdle()
  expect(JSON.parse(response(9))).toMatchObject({
    header: { status: 'status-2' },
    ion: { mz: 200 },
    kmeans: { k: 3 },
    umap: { ready: false },
    annotation: { rows: [{ name: 'compound-2' }] },
  })
})

it('guards the annotation preview when regenerating get_page after a rerank', async () => {
  showPage(1)
  harness = await createLockedAgent(
    [text('original'), toolCall('get_page', plain), text('unexpected')],
    tools,
  )
  await harness.agent.send('Review annotation ranks')
  await harness.agent.whenIdle()
  registerContextProviders({
    annotations: () => ({
      count: 0,
      rows: () => [],
      orderSignature: () => 2,
      weights: { mass: 0.25, adduct: 0, spatial: 0.75 },
    }),
  })
  await harness.agent.regenerate()
  await harness.agent.whenIdle()
  expect(harness.agent.snapshot().error).toContain('Annotation ranks changed')
  expect(harness.calls).toHaveLength(2)
})

it('keeps missing results missing if a pixel or annotation loads after submission', async () => {
  pixelSpectrum.value = null
  harness = await createLockedAgent(
    [
      toolCall('get_page', plain),
      toolCall('get_pixel_spectrum', plain, 'p'),
      toolCall('get_annotation', {}, 'a'),
      text('done'),
    ],
    tools,
  )
  const sent = harness.agent.send('Check the available results')
  showPage(1)
  await sent
  await harness.agent.whenIdle()
  const page = JSON.parse(response(1))
  expect(page).toMatchObject({ kmeans: null, umap: null, annotation: null })
  expect(page).not.toHaveProperty('ion')
  expect(response(2)).toContain('No pixel spectrum')
  expect(response(3)).toContain('Annotation data is not available')
})
