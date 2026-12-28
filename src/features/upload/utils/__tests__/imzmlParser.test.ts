import { File as NodeFile } from 'node:buffer'
import { describe, expect, it, vi } from 'vitest'
import { parseImzMLMSSettings } from '../imzmlParser'

// jsdom 的 File 没有 text()，解析器读不了内容；换用 Node 的实现
function imzml(...params: string[]): File {
  const xml = `<?xml version="1.0"?><mzML><run>${params.join('')}</run></mzML>`
  return new NodeFile([xml], 'sample.imzML') as unknown as File
}

const cv = (accession: string, name: string) =>
  `<cvParam cvRef="MS" accession="${accession}" name="${name}"/>`

describe('parseImzMLMSSettings', () => {
  it.each([
    ['MS:1003397', 'timsTOF fleX MALDI-2', 'timsTOF fleX MALDI-2'],
    ['MS:1003124', 'timsTOF fleX', 'timsTOF fleX'],
    ['MS:1003476', 'neofleX', 'neofleX'],
    ['MS:1003478', 'scimaX', 'scimaX'],
    ['MS:1003995', 'timsMRMS', 'timsMRMS'],
    ['MS:1003988', 'Xevo MRT P10', 'Xevo MRT P10'],
    ['MS:1000660', 'Xevo MRT MS', 'Xevo MRT'],
    ['MS:1003185', 'SELECT SERIES MRT', 'SELECT SERIES MRT'],
    ['MS:1003989', 'Cyclic IMS P20', 'Cyclic IMS P20'],
    ['MS:1003183', 'Synapt XS', 'SYNAPT XS'],
    ['MS:1002727', 'MALDI SYNAPT G2-Si', 'SYNAPT G2-Si'],
    ['MS:1003496', 'MALDI LTQ Orbitrap XL', 'LTQ Orbitrap XL'],
  ])('recognises instrument model %s %s', async (accession, name, expected) => {
    const settings = await parseImzMLMSSettings(imzml(cv(accession, name)))
    expect(settings.instrumentModel).toBe(expected)
    expect(settings.analyzer).not.toBe(expected)
  })

  it('recognises AFADESI from the ion source description', async () => {
    const file = imzml('<userParam name="ion source" value="AFADESI"/>')
    expect((await parseImzMLMSSettings(file)).ionSource).toBe('AFADESI')
  })

  it.each(['pixel size (x)', 'pixel size x'])('reads IMS:1000046 named "%s"', async (name) => {
    const file = imzml(
      `<cvParam cvRef="IMS" accession="IMS:1000046" name="${name}" value="50.0"/>`,
      '<cvParam cvRef="IMS" accession="IMS:1000047" name="pixel size y" value="40.0"/>',
    )
    expect(await parseImzMLMSSettings(file)).toMatchObject({ pixelSizeX: 50, pixelSizeY: 40 })
  })

  it('ignores the old IMS:1000046 "pixel size", which is an area', async () => {
    const file = imzml(
      '<cvParam cvRef="IMS" accession="IMS:1000046" name="pixel size" value="2500"/>',
    )
    expect((await parseImzMLMSSettings(file)).pixelSizeX).toBeUndefined()
  })
})

it.each([
  ['timsTOF fleX MALDI-2', 'Q-TOF', 'MALDI-2'],
  ['Orbitrap Exploris 480', 'Orbitrap', 'AP-MALDI'],
  ['iMScope QT (LCMS-9050)', 'Q-TOF', 'AP-MALDI'],
  ['MALDI-7090', 'TOF/TOF', 'MALDI'],
  ['Xevo MRT P10', 'Q-MRT', 'DESI'],
])(
  'splits %s into model, analyzer and suggested source',
  async (instrumentModel, analyzer, ionSource) => {
    const file = imzml(`<userParam name="instrument model" value="${instrumentModel}"/>`)
    expect(await parseImzMLMSSettings(file)).toMatchObject({ instrumentModel, analyzer, ionSource })
  },
)

it('uses explicit components ahead of model defaults', async () => {
  const file = imzml(
    cv('MS:1003397', 'timsTOF fleX MALDI-2'),
    cv('MS:1000073', 'electrospray ionization'),
    cv('MS:1000484', 'orbitrap'),
  )
  expect(await parseImzMLMSSettings(file)).toMatchObject({
    instrumentModel: 'timsTOF fleX MALDI-2',
    analyzer: 'Orbitrap',
    ionSource: 'ESI',
  })
})

it('keeps a hybrid analyzer when a TOF component is listed separately', async () => {
  const file = imzml(
    cv('MS:1003124', 'timsTOF fleX'),
    cv('MS:1000084', 'time-of-flight'),
    cv('MS:1002011', 'DESI'),
  )
  expect(await parseImzMLMSSettings(file)).toMatchObject({
    instrumentModel: 'timsTOF fleX',
    analyzer: 'Q-TOF',
    ionSource: 'DESI',
  })
})

it('recognizes a generic Q-TOF without inventing a model or source', async () => {
  const settings = await parseImzMLMSSettings(imzml('<userParam name="analyzer" value="Q-TOF"/>'))
  expect(settings.analyzer).toBe('Q-TOF')
  expect(settings.instrumentModel).toBeUndefined()
  expect(settings.ionSource).toBeUndefined()
})

it('prefers directly named settings over suggested instrument defaults', async () => {
  const file = imzml(
    '<userParam name="instrument model" value="neofleX"/>',
    '<userParam name="analyzer" value="TOF"/>',
    '<userParam name="ionisation_source" value="LDI"/>',
  )
  expect(await parseImzMLMSSettings(file)).toMatchObject({
    instrumentModel: 'neofleX',
    analyzer: 'TOF',
    ionSource: 'LDI',
  })
})

it.each([
  ['MS:1002634', 'Q Exactive Plus', 'Q Exactive Plus'],
  ['MS:1002993', 'Q Exactive Focus', 'Q Exactive Focus'],
  ['MS:1002877', 'Q Exactive HF-X', 'Q Exactive HF-X'],
  ['MS:1001910', 'LTQ Orbitrap Elite', 'Orbitrap Elite'],
  ['MS:1003245', 'Q Exactive UHMR', undefined],
  ['MS:1003395', 'Q Exactive GC Orbitrap', undefined],
  ['MS:1001534', 'Bruker Daltonics flex series', undefined],
])('identifies %s "%s" by number, never by a similar name', async (accession, name, model) => {
  expect((await parseImzMLMSSettings(imzml(cv(accession, name)))).instrumentModel).toBe(model)
})

it('reads the model from the value of a vendor-level term', async () => {
  const file = imzml(
    '<cvParam cvRef="MS" accession="MS:1000494" name="Thermo Scientific instrument model" value="LTQ Orbitrap XL"/>',
  )
  expect((await parseImzMLMSSettings(file)).instrumentModel).toBe('LTQ Orbitrap XL')
})

it.each([
  ['MS:1000402', 'secondary ionization', 'SIMS'],
  ['MS:1000393', 'laser desorption ionization', 'LDI'],
  ['MS:1000832', 'MALDI matrix application', undefined],
])('maps %s "%s" to the ion source %s', async (accession, name, source) => {
  expect((await parseImzMLMSSettings(imzml(cv(accession, name)))).ionSource).toBe(source)
})

describe('reading', () => {
  const spectrum = (param: string) => `<spectrum>${param}</spectrum>`
  const filler = (kb: number) => `<!--${'x'.repeat(kb * 1024)}-->`

  it('stops after the first spectrum', async () => {
    const file = imzml(
      spectrum(cv('MS:1000130', 'positive scan')),
      spectrum(cv('MS:1000127', 'centroid spectrum')),
      filler(200),
    )
    const slice = vi.spyOn(file, 'slice')
    const settings = await parseImzMLMSSettings(file)
    expect(settings).toMatchObject({ polarity: 'positive', spectrum_mode: undefined })
    expect(slice).toHaveBeenCalledTimes(1)
  })

  it('keeps reading when the header is longer than the first slice', async () => {
    const file = imzml(filler(200), cv('MS:1003124', 'timsTOF fleX'), spectrum(''))
    expect((await parseImzMLMSSettings(file)).instrumentModel).toBe('timsTOF fleX')
  })
})
