import { afterEach, describe, expect, it } from 'vitest'
import { addFeed, fetchCurrentIssue, makeIssue, parseTocFeed, type CrossrefItem } from '../src/core/crossref'
import { openAlexInfo, parseSpringer } from '../src/core/details'
import { setFetch } from '../src/core/http'
import { emailURL, writeEmail } from '../src/core/email'
import { articleURL, classify, suggestedFileName, type Paper } from '../src/core/papers'
import { isNamedAfter, opensInBrowser, pdfRequestURL } from '../src/core/pdfs'
import { defaultSlots, isDue, lastSlot, lastWeek, isoDay, slotsFor, withSlots, type FetchLog } from '../src/core/schedule'
import { defaultSettings, type Settings } from '../src/core/settings'
import { htmlText } from '../src/core/text'
import { countPubMed, paperFromEuropePMC, parseArXiv, searchPubMed } from '../src/core/topicSearch'
import { topicMatches } from '../src/core/topics'
import { emptyData, makeRows, wantedDownloads } from '../src/core/weekly'
import { emptyCollection } from '../src/core/collection'

afterEach(() => setFetch((url, init) => fetch(url, init)))

const paper = (extra: Partial<Paper> = {}): Paper => ({ id: 'x', journal: 'cell', title: 'T', authors: [], date: '2026-01-02', isOpenAccess: false, ...extra })
const item = (doi: string, extra: Partial<CrossrefItem> = {}): CrossrefItem => ({ DOI: doi, title: [doi], volume: '10', issue: '1', ...extra })
const day = (y: number, m: number, d: number) => ({ 'date-parts': [[y, m, d]] })

describe('Crossref issues', () => {
  it('takes the newest volume before the highest issue number', () => {
    const issue = makeIssue([item('10.1016/old', { volume: '9', issue: '52' }), item('10.1016/new')], 'cell')!
    expect(issue).toMatchObject({ volume: '10', number: '1' })
    expect(issue.papers.map((p) => p.id)).toEqual(['new'])
  })

  it('drops corrections and reads names, licences and dates', () => {
    const issue = makeIssue([
      item('10.1016/A', {
        title: ['Ca<sup>2+</sup> &amp; copper'], author: [{ given: 'Ana', family: 'Gómez', ORCID: 'https://orcid.org/0000-0001' }, { name: 'The Consortium' }],
        license: [{ URL: 'http://creativecommons.org/licenses/by/4.0/' }], 'published-online': day(2026, 1, 5), abstract: '<jats:title>Abstract</jats:title> Text.',
      }),
      item('10.1016/b', { title: ['Author Correction: A'] }),
      item('10.1016/c', { 'published-print': { 'date-parts': [[2026, 1]] } }),
    ], 'cell')!
    expect(issue.dateText).toBe('5 January 2026')
    expect(issue.papers).toHaveLength(2)
    expect(issue.papers[0]).toMatchObject({
      id: 'a', title: 'Ca 2+ & copper', authors: ['Ana Gómez', 'The Consortium'], firstAuthorFamily: 'Gómez', date: '2026-01-05', isOpenAccess: true, crossrefAbstract: 'Text.',
    })
    expect(issue.papers[0].authorDetails![0].orcid).toBe('0000-0001')
  })

  it('adds labels from the feed and leaves out corrections it marks', () => {
    const feed = parseTocFeed(`<item rdf:about="x"><dc:type>Preview</dc:type><prism:doi>10.1016/A</prism:doi><description><![CDATA[<p>Short.</p>]]></description>
      <link>S0092-8674(26)01199-2</link><prism:issueIdentifier>S0092-8674(25)X0025-8</prism:issueIdentifier></item>
      <item><dc:type>Correction</dc:type><dc:identifier>doi:10.1016/b</dc:identifier><description>Cell, Volume 1, Issue 2</description></item>`)
    expect(feed.get('10.1016/b')!.summary).toBeUndefined()
    const issue = addFeed(makeIssue([item('10.1016/a'), item('10.1016/b')], 'cell')!, feed)
    expect(issue.papers).toHaveLength(1)
    expect(issue.papers[0]).toMatchObject({ feedType: 'Preview', feedSummary: 'Short.', pii: 'S0092-8674(26)01199-2' })
    expect(issue.tocPageURL).toBe('https://www.cell.com/cell/issue?pii=S0092-8674%2825%29X0025-8')
  })

  it('goes by online dates for journals without print dates', async () => {
    const asked: string[] = []
    setFetch(async (url) => {
      asked.push(url)
      return Response.json({ message: { items: url.includes('from-online') ? [item('10.1371/p')] : [] } })
    })
    expect((await fetchCurrentIssue('plosbiology')).papers[0].id).toBe('p')
    expect(asked).toHaveLength(2)
  })
})

describe('other sources', () => {
  it('reads Europe PMC records and preprints', () => {
    const record = { title: 'Copper.', pmid: '7', doi: '10.1/ABC', pubTypeList: { pubType: ['Review', 'Journal Article'] }, authorList: { author: [{ firstName: 'A', lastName: 'B' }] }, isOpenAccess: 'N' }
    expect(paperFromEuropePMC(record)).toMatchObject({ id: 'pmid-7', journal: 'pubmed', title: 'Copper', authors: ['A B'], storedDOI: '10.1/abc', isOpenAccess: false })
    expect(paperFromEuropePMC({ title: 'P', source: 'PPR', doi: '10.1101/2026.01', bookOrReportDetails: { publisher: 'medRxiv' } })).toMatchObject({ id: 'medrxiv-2026.01', journal: 'medrxiv', isOpenAccess: true })
    expect(paperFromEuropePMC({ ...record, pubTypeList: { pubType: ['Published Erratum'] } })).toBeUndefined()
  })

  it('searches PubMed by keyword, journal and week', async () => {
    let body = ''
    setFetch(async (url, init) => {
      if (url.includes('esearch')) { body = String(init!.body); return Response.json({ esearchresult: { idlist: ['7'] } }) }
      return Response.json({ resultList: { result: [{ title: 'T', pmid: '7' }] } })
    })
    const found = await searchPubMed(['mitochondri*', 'copper ion'], ['Mol Cell'], { from: new Date(2026, 0, 4), to: new Date(2026, 0, 10) })
    expect(found.map((p) => p.id)).toEqual(['pmid-7'])
    const sent = new URLSearchParams(body)
    expect(sent.get('term')).toBe('(mitochondri*[tiab] OR "copper ion"[tiab]) AND ("Mol Cell"[ta])')
    expect([sent.get('mindate'), sent.get('maxdate')]).toEqual(['2026/01/04', '2026/01/10'])
  })

  it('counts a topic’s PubMed papers without fetching them', async () => {
    const asked: string[] = []
    setFetch(async (url, init) => { asked.push(new URLSearchParams(String(init!.body)).get('retmax')!); expect(url).toContain('esearch'); return Response.json({ esearchresult: { count: '1234', idlist: [] } }) })
    const week = { from: new Date(2026, 0, 4), to: new Date(2026, 0, 10) }
    expect(await countPubMed(['copper'], undefined, week)).toBe(1234)
    expect(await countPubMed(['copper'], [], week)).toBe(0)
    expect(asked).toEqual(['0'])
  })

  it('reads arXiv’s feed', () => {
    const [found, ...others] = parseArXiv(`<?xml version="1.0"?><feed><title>Search</title><entry><id>http://arxiv.org/abs/hep-th/0601001v2</id><published>2026-01-03T00:00:00Z</published>
      <title>A &lt; B\n  again</title><summary> Some\n text </summary><author><name>Ada B. Lovelace</name></author><arxiv:primary_category term="q-bio.SC"/></entry></feed>`)
    expect(others).toEqual([])
    expect(found).toMatchObject({ id: 'arxiv-hep-th_0601001', title: 'A < B again', firstAuthorFamily: 'Lovelace', date: '2026-01-03', crossrefAbstract: 'Some text', feedType: 'Preprint · q-bio.SC' })
    expect(articleURL(found)).toBe('https://arxiv.org/abs/hep-th/0601001')
  })

  it('reads Springer and OpenAlex answers', () => {
    const detail = parseSpringer({ records: [{ identifier: 'doi:10.1038/A', abstract: { h1: 'Abstract', p: 'Text' }, genre: ['NewsAndViews'], subjects: ['Science', 'Cells'] }] }).get('10.1038/a')
    expect(detail).toEqual({ abstract: 'Text', keywords: ['Cells'], articleType: 'News & Views' })
    expect(openAlexInfo({ type: 'article', topics: [{ field: { display_name: 'Physics and Astronomy' }, subfield: { display_name: 'Astronomy and Astrophysics' } }], abstract_inverted_index: { world: [1], Hello: [0] } }))
      .toEqual({ type: 'article', fields: ['astronomy-and-planetary-science'], abstract: 'Hello world' })
  })
})

describe('papers', () => {
  it('are named as on the Mac', () => {
    expect(suggestedFileName(paper({ firstAuthorFamily: 'Gómez-Banoy', title: 'α-Synuclein in naïve T cells: Ærø' }))).toBe('Gomez-Banoy_2026_Cell_Synuclein-in-naive-T-cells-r.pdf')
  })

  it('are sorted by type', () => {
    expect(classify(paper({ feedType: 'Preview' }))).toBe('other')
    expect(classify(paper({ pages: '1-9.e3' }))).toBe('research')
    expect(classify(paper({ journal: 'nature', id: 'd41586-1' }), 'News')).toBe('news')
    expect(classify(paper({ journal: 'nature', id: 'd41586-1' }), 'News & Views')).toBe('other')
    expect(classify(paper({ journal: 'nature', id: 's41586-1' }), undefined, 'review')).toBe('review')
    expect(classify(paper({ journal: 'science', feedType: 'In Depth' }))).toBe('news')
    expect(classify(paper({ journal: 'pubmed', feedType: 'Editorial|Journal Article' }))).toBe('other')
  })

  it('match topics at word starts, in any script', () => {
    const topic = { id: '1', name: '', keywords: 'mitochondri*, copper, β-catenin' }
    expect(topicMatches(topic, 'Mitochondrial DNA')).toBe(true)
    expect(topicMatches(topic, 'coppery')).toBe(false)
    expect(topicMatches(topic, 'the β-catenin pathway')).toBe(true)
    expect(topicMatches({ ...topic, keywords: '' }, 'anything')).toBe(false)
  })

  it('show once in Weekly, and are skipped only when all their fields are unticked', () => {
    const data = emptyData()
    data.issues.cell = { journal: 'cell', volume: '1', number: '1', dateText: '', papers: [paper({ id: 'a' }), paper({ id: 'b' })] }
    data.openAlex = { a: { fields: ['physics'] }, b: { fields: ['physics', 'ecology'] } }
    data.topicPapers.biorxiv.T = [paper({ id: 'biorxiv-a', journal: 'biorxiv', storedDOI: '10.1016/a' })]
    const settings = { ...defaultSettings(), topics: [{ id: 'T', name: 'T', keywords: 'zzz' }], excludedFields: ['physics' as const] }
    const shelf = { collection: emptyCollection(), reading: [], isSaved: () => false, noteSummary: () => undefined }
    const rows = makeRows(data, settings, { later: [], dismissed: [], restored: [] }, shelf).weekly
    expect(rows.map((r) => [r.id, r.skipped, r.weekly])).toEqual([['a', true, true], ['b', false, true], ['biorxiv-a', false, false]])
    expect(rows[2].topics).toEqual(['T'])
    expect(makeRows(data, settings, { later: [], dismissed: [], restored: ['a'] }, shelf).weekly[0].skipped).toBe(false)
  })
})

describe('schedule', () => {
  const wednesday = new Date(2026, 11, 16, 13)
  it('finds the latest slot and last week', () => {
    expect(lastSlot('nature', wednesday)).toEqual(new Date(2026, 11, 16, 12))
    expect(lastSlot('science', wednesday)).toEqual(new Date(2026, 11, 10, 18))
    const week = lastWeek(wednesday)
    expect([isoDay(week.from), isoDay(week.to)]).toEqual(['2026-12-06', '2026-12-12'])
  })

  it('keeps only times that differ from the usual ones', () => {
    const mine = withSlots({}, 'pubmed', [{ weekday: 2, hour: 7 }])
    expect(slotsFor('biorxiv', mine)).toEqual([{ weekday: 2, hour: 7 }])
    expect(lastSlot('pubmed', wednesday, mine)).toEqual(new Date(2026, 11, 14, 7))
    expect(withSlots(mine, 'pubmed', defaultSlots('pubmed'))).toEqual({})
    expect(withSlots(mine, 'pubmed')).toEqual({})
  })

  it('waits an hour after a failure', () => {
    const log = (attempted?: number): FetchLog => ({ fetched: { nature: +new Date(2026, 11, 16, 11) }, attempted: attempted ? { nature: attempted } : {} })
    expect(isDue('nature', log(), wednesday)).toBe(true)
    expect(isDue('nature', log(+wednesday - 60_000), wednesday)).toBe(false)
    expect(isDue('nature', { fetched: { nature: +wednesday }, attempted: {} }, wednesday)).toBe(false)
  })
})

it('decodes entities once', () => {
  expect(htmlText('a&#x3b2; &#946; &amp;lt; <i>b</i>.')).toBe('aβ β &lt; b.')
})

describe('getting PDFs', () => {
  const nature = (extra: Partial<Paper>) => paper({ id: 's41586-1', journal: 'nature', ...extra })
  it('goes through the library only when needed', () => {
    const proxy = ' https://login.school.edu/login?url= '
    expect(pdfRequestURL(nature({}), proxy)).toBe('https://login.school.edu/login?url=https://www.nature.com/articles/s41586-1.pdf')
    expect(pdfRequestURL(nature({}), '')).toBe('https://www.nature.com/articles/s41586-1.pdf')
    expect(pdfRequestURL(nature({ isOpenAccess: true }), proxy)).toBe('https://www.nature.com/articles/s41586-1.pdf')
    expect(pdfRequestURL(nature({ id: 'arxiv-2401.12345', journal: 'arxiv' }), proxy)).toBe('https://arxiv.org/pdf/2401.12345')
    expect(pdfRequestURL(nature({ id: 'pmid-1', journal: 'pubmed', storedDOI: '10.1/x', isOpenAccess: true }), proxy)).toBe('https://login.school.edu/login?url=https://doi.org/10.1/x')
    expect(pdfRequestURL(nature({}), 'file:///x?url=')).toBe('https://www.nature.com/articles/s41586-1.pdf')
  })
  it('knows which sites work in the app', () => {
    expect((['nature', 'naturephysics', 'arxiv'] as const).map((journal) => opensInBrowser(nature({ journal })))).toEqual([false, false, false])
    expect((['science', 'cell', 'pubmed', 'biorxiv', 'nejm', 'manual'] as const).every((journal) => opensInBrowser(nature({ journal })))).toBe(true)
  })
  it('recognises downloads by name', () => {
    expect(isNamedAfter(nature({ journal: 'cell', pii: 'S0092-8674(26)01199-2' }), 'PIIS0092867426011992.pdf')).toBe(true)
    expect(isNamedAfter(nature({ id: 'pmid-41234567', journal: 'pubmed', storedDOI: '10.1016/j.cell.2026.08.056' }), 'j.cell.2026.08.056 (1).pdf')).toBe(true)
    expect(isNamedAfter(nature({ id: 'pmid-12', journal: 'pubmed' }), 'notes 12.pdf')).toBe(false)
  })
})

describe('emails', () => {
  const about: Paper = { id: 'x', journal: 'manual', title: 'A <i>b</i> & c', authors: ['Ada Lovelace', 'Bo Li'], date: '2026-01-02', isOpenAccess: false, storedDOI: '10.1/a#b', journalName: 'Cell' }
  it('start with the title, journal, date and link', () => {
    const url = new URL(emailURL(about, '', defaultSettings()))
    expect(url.searchParams.get('subject')).toBe('A b & c')
    expect(url.searchParams.get('body')).toBe('A b & c\r\n\r\nCell · 2 Jan 2026\r\nhttps://doi.org/10.1/a%23b')
  })
  it('follow the wording chosen, without what the paper lacks', () => {
    const write = (emailBody: string, p = about) => writeEmail(p, 'Why {title}', { emailSubject: 'Read\n{First Author}', emailBody })
    expect(write('{authors}: {abstract} {unknown}')).toEqual({ subject: 'Read Ada Lovelace', body: 'Ada Lovelace, Bo Li: Why {title} {unknown}' })
    expect(write('{journal} · {date} · {doi}\n\n{authors}\n\nBye', { ...about, date: '', authors: [], storedDOI: undefined }).body).toBe('Cell\n\nBye')
  })
  it('stay short enough to open', () => {
    const url = emailURL(about, '😀 é '.repeat(500), { emailSubject: '{title}', emailBody: '{link}\n{abstract}' }, 2000)
    expect(url.length).toBeLessThanOrEqual(2000)
    expect(new URL(url).searchParams.get('body')).toMatch(/^https:.*\r\n😀.*…$/s)
  })
})

it('fetches only open-access research that’s wanted', () => {
  const nature = (id: string, extra: Partial<Paper> = {}) => paper({ id, journal: 'nature', isOpenAccess: true, storedDOI: `10.1/${id}`, ...extra })
  const data = { ...emptyData(), issues: { nature: { journal: 'nature' as const, volume: '1', number: '1', dateText: '', papers: [
    nature('s-copper', { title: 'Copper' }), nature('s-other'), nature('s-paid', { isOpenAccess: false }), nature('d-magazine'), nature('s-saved')] } } }
  const wanted = (extra: Partial<Settings>) => {
    const settings = { ...defaultSettings(), enabledJournals: ['nature' as const], ...extra }
    const shelf = { collection: emptyCollection(), reading: [], isSaved: (p: Paper) => p.id === 's-saved', noteSummary: () => undefined }
    return wantedDownloads(makeRows(data, settings, { later: [], dismissed: [], restored: [] }, shelf).weekly, settings).map((r) => r.id)
  }
  const topics = [{ id: 'T', name: 'Copper', keywords: 'copper' }]
  expect(wanted({})).toEqual(['s-copper', 's-other'])
  expect(wanted({ topics, downloadSelection: { allThisWeek: false, topicIDs: ['T'] } })).toEqual(['s-copper'])
  expect(wanted({ topics, downloadSelection: { allThisWeek: false, topicIDs: [] } })).toEqual([])
  expect(wanted({ downloadLevel: 'none' })).toEqual([])
})
