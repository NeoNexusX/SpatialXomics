import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { apply } from '../index'
import { sxoKeggMassSearch, sxoKeggPathwayAnnotations, summarizeBrite } from '../index'
import { SxoKeggClient } from '../client'
import { ToolRuntime } from '../../tools'
import { SystemPrompt } from '../../system-prompt'
import * as analysisContext from '../../../bridge/analysisContext'
import { refdbProxyTarget } from '../proxy'

const info = { database: 'kegg', version: '2026-11-18', imported_at: '2026-11-30T17:24:31' }
const compound = {
  database: 'compound', id: 'C00031', name: 'D-Glucose', names: ['D-Glucose', 'Glucose'],
  formula: 'C6H12O6', exact_mass: 180.0634, mol_weight: 180.16, comment: '',
  pathways: [{ id: 'map00010', name: 'Glycolysis' }], reactions: ['R00010'],
  brite: [{ id: 'br08001', name: 'Biochemical compound', path: ['Carbohydrates', 'D-Glucose'] }],
}
const pathway = {
  database: 'pathway', id: 'map00010', name: 'Glycolysis', class: 'Metabolism', description: 'Description',
  image: { url: '/refdb/kegg/pathways/map00010/image', width: 1, height: 1, bytes: 70 },
  compounds: [{ id: 'C00031', name: 'D-Glucose' }], reactions: ['R00010'],
}
const reaction = {
  database: 'reaction', id: 'R00001', name: 'Example reaction', names: ['Example reaction'],
  definition: 'A <=> B', equation: 'C00001 <=> C00002', remark: '', comment: '',
  compounds: [{ id: 'C00001', name: 'A' }], pathways: [{ id: 'map00010', name: 'Glycolysis' }],
}

function response(body: unknown, contentType = 'application/json', status = 200): Response {
  const payload = body instanceof ArrayBuffer || ArrayBuffer.isView(body) ? body as ArrayBuffer : typeof body === 'string' ? body : JSON.stringify(body)
  return new Response(payload, { status, headers: { 'Content-Type': contentType } })
}

async function makeContext(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  apply(ctx)
  return ctx
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('RefDB JSON client and tool registration', () => {
  it('constructs the snapshot proxy with its /refdb prefix and query intact', () => {
    const proxy = refdbProxyTarget('https://sxo.neonexus.top/refdb')
    expect(proxy.target).toBe('https://sxo.neonexus.top')
    expect(proxy.rewrite('/sxo-refdb/kegg/compounds?q=a%2Bb')).toBe('/refdb/kegg/compounds?q=a%2Bb')
    expect(proxy.rewrite('/kegg/compounds?q=a%2Bb')).toBe('/refdb/kegg/compounds?q=a%2Bb')
    expect(refdbProxyTarget('http://localhost:8000').rewrite('/sxo-refdb/health')).toBe('/health')
    expect(() => refdbProxyTarget('http://example.com/refdb')).toThrow('HTTPS')
  })

  it('uses JSON snake_case fields and + keyword syntax instead of official TXT/a-text', async () => {
    const fetcher = vi.fn(async (url: string) => response(url.includes('?') ? { entries: [compound], offset: 0, limit: 50 } : url.endsWith('/kegg') ? info : compound))
    vi.stubGlobal('fetch', fetcher)
    const ctx = await makeContext()
    try {
      const result = await ctx.tools.execute({ callId: 'find', name: 'sxo_kegg_search', arguments: { collection: 'compounds', query: 'glucose phosphate' }, signal: new AbortController().signal })
      expect(result.isError).toBe(false)
      expect(fetcher.mock.calls[0]![0]).toContain('q=glucose%2Bphosphate')
      expect(result.content).toContain('C6H12O6')
      expect(result.content).toContain('version=2026-11-18')
      const detail = await ctx.tools.execute({ callId: 'detail', name: 'sxo_kegg_compound', arguments: { ids: ['cpd:C00031'] }, signal: new AbortController().signal })
      expect(detail.content).toContain('names: D-Glucose; Glucose')
      expect(detail.content).toContain('reactions: R00010')
      expect(detail.content).toContain('Carbohydrates > D-Glucose')
    } finally { await ctx.fiber.dispose() }
  })

  it('reads reaction JSON, individual ids, links and preserves per-id errors', async () => {
    const fetcher = vi.fn(async (url: string) => {
      if (url.endsWith('/kegg')) return response(info)
      if (url.includes('/links/')) return response({ links: [{ source: 'C00031', target: 'map00010' }] })
      if (url.endsWith('/C99999')) return response({ detail: 'KEGG entry not found' }, 'application/json', 404)
      return response(url.includes('/reactions/') ? reaction : compound)
    })
    vi.stubGlobal('fetch', fetcher)
    const ctx = await makeContext()
    try {
      const detail = await ctx.tools.execute({ callId: 'reaction', name: 'sxo_kegg_reaction', arguments: { ids: ['rn:R00001'] }, signal: new AbortController().signal })
      expect(detail.content).toContain('equation: C00001 <=> C00002')
      const batch = await ctx.tools.execute({ callId: 'batch', name: 'sxo_kegg_compound', arguments: { ids: ['C00031', 'C99999'] }, signal: new AbortController().signal })
      expect(batch.content).toContain('D-Glucose')
      expect(batch.content).toContain('No compounds entry C99999')
      expect(fetcher.mock.calls.some((call) => String(call[0]).includes('C00031+C99999'))).toBe(false)
      const links = await ctx.tools.execute({ callId: 'links', name: 'sxo_kegg_link', arguments: { collection: 'compounds', entryId: 'C00031', target: 'pathways' }, signal: new AbortController().signal })
      expect(links.content).toContain('"target": "map00010"')
    } finally { await ctx.fiber.dispose() }
  })

  it('applies the declared offset/limit to an id batch so the footer can be followed', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url)
      return response(url.endsWith('/kegg') ? info : compound)
    }))
    const ctx = await makeContext()
    try {
      const ids = ['C00001', 'C00002', 'C00003', 'C00004', 'C00005', 'C00006', 'C00007']
      const first = await ctx.tools.execute({ callId: 'ids-first', name: 'sxo_kegg_compound', arguments: { ids, limit: 4 }, signal: new AbortController().signal })
      expect(first.content).toContain('[3 more; nextOffset=4; repeat the same query arrays with offset=4]')
      const rest = await ctx.tools.execute({ callId: 'ids-rest', name: 'sxo_kegg_compound', arguments: { ids, limit: 4, offset: 4 }, signal: new AbortController().signal })
      expect(rest.content).not.toContain('nextOffset')
      expect(urls.filter((url) => /C\d{5}$/.test(url))).toHaveLength(7)
    } finally { await ctx.fiber.dispose() }
  })

  it('reports full pages as possible continuations, never an invented total', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => response(url.endsWith('/kegg') ? info : { entries: [{ id: 'C00031', name: 'Glucose' }], offset: 0, limit: 1 })))
    const page = await new SxoKeggClient().search('compounds', 'glucose', undefined, 0, 1)
    expect(page.entries).toHaveLength(1)
    const ctx = await makeContext()
    try {
      const result = await ctx.tools.execute({ callId: 'page', name: 'sxo_kegg_search', arguments: { collection: 'compounds', query: 'glucose', limit: 1 }, signal: new AbortController().signal })
      expect(result.content).toContain('"hasMore": true')
      expect(result.content).toContain('"nextOffset": 1')
      expect(result.content).not.toContain('"total":')
    } finally { await ctx.fiber.dispose() }
  })

  it('distinguishes 422 validation arrays, 503 readiness and HTML from JSON', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response({ detail: [{ loc: ['query', 'limit'], msg: 'bad', type: 'int' }] }, 'application/json', 422))
      .mockResolvedValueOnce(response({ detail: 'Reference database is not loaded' }, 'application/json', 503))
      .mockResolvedValueOnce(response('<html>SPA</html>', 'text/html'))
    vi.stubGlobal('fetch', fetcher)
    await expect(new SxoKeggClient().search('compounds', 'glucose')).rejects.toThrow('int')
    await expect(new SxoKeggClient().search('compounds', 'glucose')).rejects.toThrow('not loaded')
    await expect(new SxoKeggClient().search('compounds', 'glucose')).rejects.toThrow('non-JSON')
  })

  it('attaches a verified PNG for exactly one pathway', async () => {
    const bytes = new Uint8Array(70)
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1])
    const png = bytes.buffer as ArrayBuffer
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/image') ? response(png, 'image/png') : response(url.endsWith('/kegg') ? info : pathway)))
    const ctx = await makeContext()
    try {
      const result = await ctx.tools.execute({ callId: 'image', name: 'sxo_kegg_pathway', arguments: { ids: ['path:map00010'], withImage: true }, signal: new AbortController().signal })
      expect(result.isError).toBe(false)
      expect(result.content).toContain('Glycolysis')
    } finally { await ctx.fiber.dispose() }
  })

  it('summarizes a large BRITE tree with an explicit truncated flag', async () => {
    const summary = summarizeBrite({ name: 'root', children: Array.from({ length: 200 }, (_, i) => ({ name: `leaf ${i}`, entry_id: `C${String(i).padStart(5, '0')}`, entry_type: 'compound' })) })
    expect(summary.truncated).toBe(true)
    expect(summary.entryCount).toBe(200)
    const fetcher = vi.fn(async (url: string) => response(url.endsWith('/kegg') ? info : url.endsWith('/tree') ? { name: 'root', children: [{ name: 'Glucose', entry_id: 'C00031', entry_type: 'compound' }] } : { database: 'brite', id: 'br08001', name: 'Biochemical compound', title: 'Biochemical compound', category: 'compound', node_count: 2 }))
    vi.stubGlobal('fetch', fetcher)
    const ctx = await makeContext()
    try {
      const result = await ctx.tools.execute({ callId: 'brite', name: 'sxo_kegg_tree', arguments: { entryId: 'br:br08001' }, signal: new AbortController().signal })
      expect(result.content).toContain('"entryCount": 1')
      expect(result.content).toContain('C00031')
    } finally { await ctx.fiber.dispose() }
  })
})

describe('mass and pathway annotation scans', () => {
  it('uses inclusive exact-mass range and ranks candidates by delta ppm', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url)
      return response(url.endsWith('/kegg') ? info : { entries: [{ id: 'C00095', name: 'Fructose', exact_mass: 180.0634 }], offset: 0, limit: 200 })
    }))
    const out = await sxoKeggMassSearch(181.0708, '[M+H]+', 10, 0, 10)
    expect(out).toContain('C00095')
    expect(out).toContain('"complete": true')
    expect(urls[0]).toContain('match=exact_mass')
    expect(urls[0]).toContain(encodeURIComponent('180.061713-180.065334'))
  })

  it('offers a next page only while ranked matches remain', async () => {
    const entries = [180.0634, 180.0635, 180.0636].map((exact_mass, i) => ({ id: `C0000${i + 1}`, name: 'Hit', exact_mass }))
    vi.stubGlobal('fetch', vi.fn(async (url: string) => response(url.endsWith('/kegg') ? info : { entries, offset: 0, limit: 200 })))
    const page = async (offset: number) => JSON.parse((await sxoKeggMassSearch(181.0708, '[M+H]+', 10, offset, 2)).split('\nsource:')[0]!).window
    expect(await page(0)).toEqual({ total: 3, offset: 0, limit: 2, returned: 2, nextOffset: 2 })
    expect(await page(2)).toEqual({ total: 3, offset: 2, limit: 2, returned: 1, nextOffset: null })
  })

  it('matches annotation rows without a nonexistent HMDB cross-reference index', async () => {
    const rows = [
      { rank: 1, name: 'D-Glucose', formula: 'C6H12O6', adduct: '[M+H]+', obsMz: 181.07, candidates: [{ id: 'C00031', name: 'D-Glucose' }] },
      { rank: 2, name: 'D-Fructose', formula: 'C6H12O6', adduct: '[M+H]+', obsMz: 181.07, candidates: [{ id: 'HMDB0000001', name: 'Other' }] },
    ]
    vi.spyOn(analysisContext, 'getAnnotationRows').mockReturnValue(rows as never)
    vi.stubGlobal('fetch', vi.fn(async (url: string) => response(url.endsWith('/kegg') ? info : url.includes('/pathways/') ? pathway : compound)))
    const out = JSON.parse((await sxoKeggPathwayAnnotations('path:map00010', new AbortController().signal)).split('\nsource:')[0]!)
    expect(out.scanComplete).toBe(true)
    expect(out.nextMemberOffset).toBeNull()
    expect(out.matchedMoleculeCount).toBe(1)
    expect(out.matches[0].idEvidence.C00031).toBe('id')
    expect(out.matches[1].idEvidence.C00031).toBe('formula')
    expect(out.formulaOnlyCandidateCount).toBe(1)
    expect(out.note).toContain('does not expose KEGG DBLINKS/HMDB')
  })

  it('reports unresolved members as incomplete, and rejects missing annotation context', async () => {
    vi.spyOn(analysisContext, 'getAnnotationRows').mockReturnValue([{ rank: 1, name: 'Glucose', formula: 'C6H12O6', candidates: [] }] as never)
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/kegg')) return response(info)
      if (url.includes('/pathways/')) return response({ ...pathway, compounds: [pathway.compounds[0], { id: 'C00095', name: 'Fructose' }] })
      if (url.endsWith('/C00095')) return response({ detail: 'missing' }, 'application/json', 404)
      return response(compound)
    }))
    const out = JSON.parse((await sxoKeggPathwayAnnotations('map00010', new AbortController().signal)).split('\nsource:')[0]!)
    expect(out.scanComplete).toBe(false)
    expect(out.nextMemberOffset).toBeNull()
    expect(out.missingMemberIds).toEqual(['C00095'])
    expect(out.note).toContain('missingMemberIds')
    vi.spyOn(analysisContext, 'getAnnotationRows').mockReturnValue(null)
    await expect(sxoKeggPathwayAnnotations('map00010', new AbortController().signal)).rejects.toThrow('Annotation data is unavailable')
  })

  it('never presents a continued page as the whole pathway', async () => {
    const compounds = Array.from({ length: 101 }, (_, i) => ({ id: `C${String(i + 1).padStart(5, '0')}`, name: `Member ${i + 1}` }))
    vi.spyOn(analysisContext, 'getAnnotationRows').mockReturnValue([{ rank: 1, name: 'Glucose', formula: 'C6H12O6', candidates: [] }] as never)
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/kegg')) return response(info)
      if (url.includes('/pathways/')) return response({ ...pathway, compounds })
      return response({ ...compound, id: url.slice(-6) })
    }))
    const scan = async (offset: number) => JSON.parse((await sxoKeggPathwayAnnotations('map00010', new AbortController().signal, offset)).split('\nsource:')[0]!)
    const first = await scan(0)
    expect(first).toMatchObject({ scanComplete: false, nextMemberOffset: 100, memberWindow: { from: 0, scanned: 100 } })
    expect(first.note).toContain('memberOffset=nextMemberOffset')
    const last = await scan(first.nextMemberOffset)
    expect(last).toMatchObject({ scanComplete: false, nextMemberOffset: null, memberWindow: { from: 100, scanned: 1 } })
    expect(last.note).toContain('last page')
  })
})
