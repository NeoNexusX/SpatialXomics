import { afterAll, describe, expect, it } from 'vitest'
import { i18n, loadCoreMessages, loadFeatureMessages, type Locale } from '@/i18n'
import { DATABASE_SOURCES } from '../index'
import { hmdbSource, originLabel } from '../hmdb'

describe('hmdbSource', () => {
  it('is registered as the first database source', () => {
    expect(DATABASE_SOURCES[0]).toBe(hmdbSource)
  })

  it('declares columns in the agreed order', () => {
    expect(hmdbSource.columns.map((c) => c.key)).toEqual([
      'id',
      'formula',
      'name',
      'inchi',
      'mass',
      'origin',
      'pubchem',
      'hmdb',
    ])
    // PubChem 检索用名称（与注释面板一致）
    expect(hmdbSource.columns.find((c) => c.key === 'pubchem')!.pubchemField).toBe('name')
  })

  it('offers copy buttons on name and InChI only', () => {
    expect(hmdbSource.columns.filter((c) => c.copyable).map((c) => c.key)).toEqual([
      'name',
      'inchi',
    ])
  })

  it('links HMDB entries via the shared compoundUrl logic', () => {
    const col = hmdbSource.columns.find((c) => c.key === 'hmdb')!
    expect(col.link!({ id: 'HMDB0000001' })).toBe('https://hmdb.ca/metabolites/HMDB0000001')
    expect(col.link!({ id: 'not-an-id' })).toBeNull()
  })

  it('points rowKey at one of its own columns and ships a fetcher', () => {
    const keys = hmdbSource.columns.map((c) => c.key)
    expect(keys).toContain(hmdbSource.rowKey)
    expect(typeof hmdbSource.fetcher).toBe('function')
  })

  describe('texts', () => {
    afterAll(() => {
      i18n.global.locale.value = 'en'
    })

    it.each<[Locale, string]>([
      ['en', 'Endogenous'],
      ['zh-CN', '内源性'],
    ])('names every column and known origin in %s', async (locale, endogenous) => {
      i18n.global.locale.value = locale
      await Promise.all([loadCoreMessages(locale), loadFeatureMessages('databases')])
      // 缺文案时 t() 返回 key 本身
      for (const col of hmdbSource.columns)
        expect(col.label(), `${col.key} label`).not.toMatch(/\w\.\w/)
      expect(originLabel('endogenous')).toBe(endogenous)
      expect(originLabel('brand-new-value')).toBe('brand-new-value')
    })
  })
})
