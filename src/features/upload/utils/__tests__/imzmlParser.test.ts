import { File as NodeFile } from 'node:buffer'
import { describe, expect, it } from 'vitest'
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
    expect(settings.analyzer).toBe(expected)
  })

  it('recognises AFADESI from the ion source description', async () => {
    const file = imzml('<userParam name="ion source" value="AFADESI"/>')
    expect((await parseImzMLMSSettings(file)).ionSource).toBe('AFADESI')
  })
})
