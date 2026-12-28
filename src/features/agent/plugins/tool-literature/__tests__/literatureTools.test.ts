import { afterEach, describe, expect, it, vi } from 'vitest'
import { TOOL_RESULT_CHARS_EVIDENCE } from '../../tools'
import { toolContext } from '../../../__tests__/toolContext'
import * as literature from '../index'
import { buildEuropePmcQuery, europepmcSearch } from '../europepmc'
import { europepmcFulltext, normalizePmcid, parseJatsFulltext } from '../fulltext'
import { pubmedSearch } from '../pubmed'
import { decodeHtmlEntities, fetchWithRetry, MAX_ABSTRACT_CHARS } from '../shared'

afterEach(() => vi.unstubAllGlobals())

function respond(body: unknown) {
  const fetcher = vi.fn(async (..._args: unknown[]) => Response.json(body))
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}

describe('tool-literature plugin contract', () => {
  it('registers all three tools with PubMed-first routing guidance and expected limits', async () => {
    const ctx = await toolContext(literature)
    const tool = (name: string) => ctx.tools.list().find((c) => c.name === name)!

    const pm = tool('pubmed_search')
    const ep = tool('europepmc_search')
    const ft = tool('europepmc_fulltext')

    expect(pm.timeoutMs).toBe(60000)
    expect(ep.timeoutMs).toBe(60000)
    expect(ft.timeoutMs).toBe(90000)
    for (const t of [pm, ep, ft]) expect(t.maxResultChars).toBe(TOOL_RESULT_CHARS_EVIDENCE)

    expect(pm.parameters.properties).toMatchObject({
      sort: {},
      fromYear: {},
      toYear: {},
      pubType: {},
      excludeIds: {},
    })
    expect(ep.parameters.properties).toMatchObject({
      sort: {},
      fromYear: {},
      toYear: {},
      openAccessOnly: {},
      source: {},
      cursor: {},
      excludeIds: {},
    })
    expect(ft.parameters.properties).toMatchObject({ pmcid: {}, section: {}, keywords: {} })

    expect(pm.description).toContain('Search PubMed first')
    expect(pm.description).toContain('For usual journal-evidence requests, start here')
    expect(pm.description).toContain('If PubMed errors, returns no useful hits')
    expect(pm.description).toContain(
      'Use europepmc_search directly when the request specifically needs preprints',
    )
    expect(pm.description).not.toContain('Choose freely')
    expect(ep.description).toContain(
      'For ordinary peer-reviewed journal evidence, start with pubmed_search',
    )
    expect(ep.description).toContain('when the request needs preprints')
    expect(ep.description).not.toContain(
      'Choose freely between europepmc_search and pubmed_search',
    )
    expect(ep.description).toContain('[tiab]')
    expect(ep.description).toContain('not peer-reviewed')
  })
})

describe('Europe PMC search', () => {
  it('builds filtered, sorted, cursor-paginated requests safely', async () => {
    expect(
      buildEuropePmcQuery('taurine OR hypotaurine', {
        fromYear: 2021,
        toYear: 2025,
        openAccessOnly: true,
        source: 'peer_reviewed',
      }),
    ).toBe('(taurine OR hypotaurine) AND PUB_YEAR:[2021 TO 2025] AND OPEN_ACCESS:y AND NOT SRC:PPR')
    expect(buildEuropePmcQuery('maldi', { fromYear: 2023, source: 'preprint' })).toBe(
      '(maldi) AND PUB_YEAR:[2023 TO 9999] AND SRC:PPR',
    )
    expect(() => buildEuropePmcQuery('q', { fromYear: 2025, toYear: 2020 })).toThrow('fromYear')

    const fetcher = respond({ hitCount: 0, resultList: { result: [] } })
    await europepmcSearch('lipids', { sort: 'cited', cursor: 'AoII+1/2=', maxResults: 3 })
    const url = String(fetcher.mock.calls[0]![0])
    expect(url).toContain('resultType=core')
    expect(url).toContain('sort=CITED%20desc')
    expect(url).toContain('cursorMark=AoII%2B1%2F2%3D')
  })

  it('formats enriched fields, full abstracts up to 2000 chars, preprint notice, and OA status', async () => {
    const longAbs = 'A'.repeat(1500)
    const tooLong = 'B'.repeat(2100)
    respond({
      hitCount: 2,
      nextCursorMark: 'NEXT',
      resultList: {
        result: [
          {
            id: '12345',
            source: 'MED',
            title: 'Imaging lipids.',
            firstPublicationDate: '2024-03-15',
            journalInfo: { journal: { title: 'Anal Chem' } },
            authorList: {
              author: [
                { fullName: 'Smith J' },
                { fullName: 'Doe A' },
                { fullName: 'Lee C' },
                { fullName: 'Ng D' },
              ],
            },
            pubTypeList: { pubType: ['Journal Article', 'Research Support, N.I.H., Extramural'] },
            citedByCount: 27,
            keywordList: { keyword: ['MALDI', 'lipids'] },
            abstractText: `<h4>Results</h4><p>${longAbs}</p>`,
            doi: '10.1234/example',
            pmcid: 'PMC1234',
            isOpenAccess: 'Y',
          },
          {
            id: 'PPR9',
            source: 'PPR',
            title: 'Fresh <i>preprint</i>',
            pubYear: '2026',
            bookOrReportDetails: { publisher: 'bioRxiv' },
            pubTypeList: { pubType: ['Preprint'] },
            abstractText: tooLong,
          },
        ],
      },
    })

    const out = await europepmcSearch('lipids', { maxResults: 2 })
    expect(out).not.toContain('next_cursor:') // hitCount === returned on first page
    expect(out).toContain('Anal Chem 2024-03-15 | PMID 12345 | PMCID PMC1234 | doi:10.1234/example')
    expect(out).toContain('authors: Smith J, Doe A, Lee C, et al.')
    expect(out).toContain('types: Journal Article')
    expect(out).not.toContain('Research Support')
    expect(out).toContain('cited_by: 27')
    expect(out).toContain('keywords: MALDI, lipids')
    expect(out).toContain('fulltext: available (OA PMCID PMC1234; use europepmc_fulltext)')
    expect(out).toContain(longAbs)
    expect(out).toContain('Fresh preprint [PREPRINT — NOT PEER-REVIEWED]')
    expect(out).toContain('types: Preprint (not peer-reviewed)')
    expect(out).toContain('fulltext: unavailable')
    expect(out).toContain(`${'B'.repeat(MAX_ABSTRACT_CHARS)}…`)
    expect(out).not.toContain('PMID PPR9')
  })

  it('handles pagination cursor, excludeIds (including Provider tokens), and retries 503 once', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(
        Response.json({
          hitCount: 50,
          nextCursorMark: 'CUR2',
          resultList: {
            result: [
              { id: 'PPR1', source: 'PPR', title: 'Seen' },
              { id: 'PPR2', source: 'PPR', title: 'Kept' },
            ],
          },
        }),
      )
    vi.stubGlobal('fetch', fetcher)

    const paged = await europepmcSearch('q', { maxResults: 2, retryDelayMs: 0 })
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(paged).toContain('next_cursor: CUR2')

    respond({
      hitCount: 50,
      nextCursorMark: 'CUR3',
      resultList: {
        result: [
          { id: 'PPR1', source: 'PPR', title: 'Seen' },
          { id: 'PPR2', source: 'PPR', title: 'Kept' },
          { id: 'PPR3', source: 'PPR', title: 'Extra' },
        ],
      },
    })
    const excluded = await europepmcSearch('q', {
      maxResults: 1,
      excludeIds: ['Provider:PPR:PPR1'],
    })
    expect(excluded).not.toContain('Seen')
    expect(excluded).toContain('Kept')
    expect(excluded).not.toContain('next_cursor:') // overfetch truncated locally
  })
})

describe('PubMed search', () => {
  it('supports date sort, year range, pubType, enriched fields, and 2000-char abstracts', async () => {
    const absText = 'Taurine signal '.repeat(80).trim()
    const efetchXml = `<?xml version="1.0"?><PubmedArticleSet><PubmedArticle><MedlineCitation>
      <PMID>111</PMID>
      <Article><Abstract><AbstractText Label="RESULTS">${absText}</AbstractText></Abstract></Article>
      <KeywordList><Keyword>MALDI-MSI</Keyword><Keyword>taurine</Keyword></KeywordList>
    </MedlineCitation></PubmedArticle></PubmedArticleSet>`

    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ esearchresult: { count: '12', idlist: ['111'] } }))
      .mockResolvedValueOnce(
        Response.json({
          result: {
            uids: ['111'],
            '111': {
              title: 'Lipid imaging.',
              fulljournalname: 'Anal Chem',
              pubdate: '2024 Mar',
              authors: [{ name: 'A1' }, { name: 'A2' }, { name: 'A3' }, { name: 'A4' }],
              pubtype: ['Review', 'Research Support, Non-U.S. Gov\'t'],
              articleids: [
                { idtype: 'doi', value: '10.1021/test' },
                { idtype: 'pmc', value: 'PMC7777' },
              ],
            },
          },
        }),
      )
      .mockResolvedValueOnce(new Response(efetchXml))
    vi.stubGlobal('fetch', fetcher)

    const out = await pubmedSearch('taurine OR lipid', {
      maxResults: 2,
      sort: 'date',
      fromYear: 2022,
      pubType: 'review',
    })
    const esearchUrl = String(fetcher.mock.calls[0]![0])
    expect(esearchUrl).toContain('sort=pub_date')
    expect(esearchUrl).toContain('datetype=pdat&mindate=2022/01/01&maxdate=3000/12/31')
    expect(decodeURIComponent(esearchUrl)).toContain('(taurine OR lipid) AND "Review"[pt]')
    expect(out).toContain('Anal Chem 2024 Mar | PMID 111 | PMCID PMC7777 | doi:10.1021/test')
    expect(out).toContain('authors: A1, A2, A3, et al.')
    expect(out).toContain('types: Review')
    expect(out).toContain('keywords: MALDI-MSI, taurine')
    expect(out).toContain('paper_ids: PMID:111 | PMCID:PMC7777 | DOI:10.1021/test')
    expect(out).toContain(`abstract: RESULTS: ${absText}`)
  })

  it('degrades gracefully when efetch fails and short-circuits zero hits', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ esearchresult: { count: '1', idlist: ['111'] } }))
      .mockResolvedValueOnce(
        Response.json({ result: { uids: ['111'], '111': { title: 'Only title', pubdate: '2023' } } }),
      )
      .mockRejectedValueOnce(new Error('efetch down'))
    vi.stubGlobal('fetch', fetcher)

    const partial = await pubmedSearch('q', { maxResults: 1 })
    expect(partial).toContain('PMID 111')
    expect(partial).toContain('abstract fetch failed')

    const emptyFetch = respond({ esearchresult: { idlist: [], count: '0' } })
    expect(await pubmedSearch('nothing')).toContain('No PubMed results')
    expect(emptyFetch).toHaveBeenCalledOnce()
  })

  it('excludes PubMed hits by DOI/PMCID and retries transient 429 on efetch', async () => {
    const efetchXml = `<?xml version="1.0"?><PubmedArticleSet><PubmedArticle><MedlineCitation>
      <PMID>222</PMID>
      <Article><Abstract><AbstractText>Kept abstract.</AbstractText></Abstract></Article>
    </MedlineCitation></PubmedArticle></PubmedArticleSet>`
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ esearchresult: { count: '2', idlist: ['111', '222'] } }))
      .mockResolvedValueOnce(
        Response.json({
          result: {
            uids: ['111', '222'],
            '111': {
              title: 'Already seen by DOI.',
              pubdate: '2024',
              articleids: [{ idtype: 'doi', value: '10.1021/seen' }],
            },
            '222': {
              title: 'Fresh hit.',
              pubdate: '2025',
              articleids: [{ idtype: 'doi', value: '10.1021/fresh' }],
            },
          },
        }),
      )
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
      .mockResolvedValueOnce(new Response(efetchXml))
    vi.stubGlobal('fetch', fetcher)

    const out = await pubmedSearch('lipids', {
      maxResults: 1,
      excludeIds: ['DOI:10.1021/seen'],
      retryDelayMs: 0,
    })
    expect(fetcher).toHaveBeenCalledTimes(4)
    expect(out).not.toContain('Already seen by DOI')
    expect(out).toContain('PMID 222')
    expect(out).toContain('Kept abstract.')
  })
})

describe('fetchWithRetry', () => {
  const options = { timeoutMs: 20, retryDelayMs: 0 }
  const hang = (signal: AbortSignal) =>
    new Promise<string>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })

  it('gives a hanging request one more try, then reports the time limit', async () => {
    const recovers = vi.fn(hang).mockImplementationOnce(hang).mockResolvedValueOnce('late answer')
    await expect(fetchWithRetry(recovers, options)).resolves.toBe('late answer')
    const hangs = vi.fn(hang)
    await expect(fetchWithRetry(hangs, options)).rejects.toThrow('timed out after 20ms')
    expect(hangs).toHaveBeenCalledTimes(2)
  })

  it('stops at once, without a retry, when the caller cancels', async () => {
    const controller = new AbortController()
    const hangs = vi.fn(hang)
    const pending = fetchWithRetry(hangs, { ...options, signal: controller.signal })
    controller.abort(new Error('stopped by the user'))
    await expect(pending).rejects.toThrow('stopped by the user')
    expect(hangs).toHaveBeenCalledOnce()
  })
})

describe('Europe PMC fulltext', () => {
  const jatsXml = `<?xml version="1.0"?>
  <article>
    <front><article-meta>
      <article-id pub-id-type="pmid">999</article-id>
      <article-id pub-id-type="doi">10.1000/oa</article-id>
      <title-group><article-title>MSI Methods Study.</article-title></title-group>
      <pub-date><year>2025</year></pub-date>
      <abstract><p>Abstract overview of MALDI.</p></abstract>
    </article-meta></front>
    <body>
      <sec sec-type="methods"><title>Materials and Methods</title>
        <p>Tissue sections were coated with DHB matrix.</p>
        <p>Spectra were acquired in negative ion mode.</p>
      </sec>
      <sec><title>Results and Discussion</title>
        <p>Taurine localized in renal cortex.</p>
      </sec>
    </body>
    <back><ref-list><ref><p>Reference entry DHB should be skipped.</p></ref></ref-list></back>
  </article>`

  it('validates PMCID and reports clear 404 for non-OA papers', async () => {
    expect(normalizePmcid('pmcid:pmc42')).toBe('PMC42')
    expect(() => normalizePmcid('12345')).toThrow('Invalid PMCID')

    const fetcher = vi.fn(async () => new Response('not found', { status: 404 }))
    vi.stubGlobal('fetch', fetcher)
    await expect(europepmcFulltext('PMC42', { retryDelayMs: 0 })).rejects.toThrow('not open access')
    expect(fetcher).toHaveBeenCalledOnce() // 404 must not retry
  })

  it('extracts by section and keywords while skipping <back> references', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(jatsXml)))

    const methods = await europepmcFulltext('PMC100', { section: 'methods', keywords: ['DHB'] })
    expect(methods).toContain('## Materials and Methods')
    expect(methods).toContain('DHB matrix')
    expect(methods).not.toContain('negative ion mode')
    expect(methods).not.toContain('Reference entry')

    const merged = await europepmcFulltext('PMC100', { section: 'discussion' })
    expect(merged).toContain('## Results and Discussion')
    expect(merged).toContain('renal cortex')

    const missing = await europepmcFulltext('PMC100', { section: 'conclusion' })
    expect(missing).toContain('available_sections: Abstract | Materials and Methods | Results and Discussion')
  })

  it('preserves angle-bracket math expressions in XML titles and decodes entities without double-unescaping', () => {
    const mathXml = `<?xml version="1.0"?><article><front><article-meta>
      <title-group><article-title>Lipids with m/z &lt; 500 and &gt; 200.</article-title></title-group>
      <abstract><p>Summary.</p></abstract>
    </article-meta></front></article>`
    expect(parseJatsFulltext(mathXml, 'PMC200')).toContain('title: Lipids with m/z < 500 and > 200')
    expect(decodeHtmlEntities('&amp;lt; &#177; &#x2264;')).toBe('&lt; ± ≤')
  })
})

it('rejects empty queries without issuing requests', async () => {
  const fetcher = respond({})
  await expect(pubmedSearch('  ')).rejects.toThrow('nonempty')
  await expect(europepmcSearch('  ')).rejects.toThrow('nonempty')
  expect(fetcher).not.toHaveBeenCalled()
})
