import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { arxivIn, doiInAddress, doiInPage, linkArgument, readLink, resolve } from '../src/core/browserAdd'
import { setFetch } from '../src/core/http'
import { BrowserAdd } from '../src/main/browserAdd'
import { Library } from '../src/main/library'
import { JsonFile } from '../src/main/store'

afterEach(() => setFetch((url, init) => fetch(url, init)))

const pubmed = (doi = '10.1000/x') => new Response(`<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID>7</PMID><Article><ArticleTitle>Copper</ArticleTitle></Article></MedlineCitation>
  <PubmedData><ArticleIdList><ArticleId IdType="doi">${doi}</ArticleId></ArticleIdList></PubmedData></PubmedArticle></PubmedArticleSet>`)
const none = () => Response.json({ esearchresult: { idlist: [] }, resultList: { result: [] } })
/** Answers by what's in the address; anything else finds nothing. */
const sources = (answers: Record<string, () => Response>) => {
  const asked: string[] = []
  setFetch(async (url) => { asked.push(url); return (Object.entries(answers).find(([part]) => url.includes(part))?.[1] ?? none)() })
  return asked
}

describe('links', () => {
  it('are read, and others ignored', () => {
    expect(readLink('weeklypapers://add?doi=10.1000%2Fx&title=A%20%26%20B&evil=1')).toEqual({ add: { doi: '10.1000/x', title: 'A & B', pmid: undefined, arxiv: undefined, url: undefined } })
    expect(readLink('weeklypapers://open?id=pmid-7')).toEqual({ open: 'pmid-7' })
    expect(readLink('weeklypapers://reading-list')).toEqual({ readingList: true })
    expect(['https://add?doi=1', 'weeklypapers://delete', 'weeklypapers://open', 'nonsense'].map(readLink)).toEqual(Array(4).fill(undefined))
    expect(linkArgument(['app.exe', '--flag', 'weeklypapers://add?url=x.pdf'])).toBe('weeklypapers://add?url=x.pdf')
  })
  it('say which DOI', () => {
    const doi = (url: string) => doiInAddress(new URL(url))
    expect(doi('https://www.science.org/doi/full/10.1126/science.abc1234?af=R')).toBe('10.1126/science.abc1234')
    expect(doi('https://www.biorxiv.org/content/10.1101/2024.01.02.573000v2.full.pdf')).toBe('10.1101/2024.01.02.573000')
    expect(doi('https://www.frontiersin.org/articles/10.3389/fcell.2024.123/full')).toBe('10.3389/fcell.2024.123')
    expect(doi('https://www.cell.com/action/x?doi=10.1016%2Fj.cell.2024.01.001&x=1')).toBe('10.1016/j.cell.2024.01.001')
    expect(doi('https://www.nature.com/articles/s41586-024-01234-5.pdf')).toBe('10.1038/s41586-024-01234-5')
    expect(doi('https://example.org/articles/s41586-024-01234-5')).toBeUndefined()
    expect(doi('https://notnature.com/articles/abc%')).toBeUndefined()
  })
  it('finds the DOI in a page’s tags', () => {
    expect(doiInPage('<meta content="doi:10.1/no"><meta content=\'10.1000/x&amp;y\' name="Citation_DOI">')).toBe('10.1000/x&y')
    expect(doiInPage('<meta name="dc.identifier" content="S1234"><p>10.1000/other')).toBeUndefined()
  })
})

describe('looking a paper up', () => {
  it('goes by PMID, then DOI', async () => {
    const asked = sources({ efetch: pubmed })
    expect(await resolve({ pmid: '7', doi: '10.1000/x' })).toMatchObject({ paper: { id: 'pmid-7' } })
    expect(asked).toHaveLength(1)
    sources({ esearch: () => Response.json({ esearchresult: { idlist: ['7'] } }), efetch: pubmed })
    expect(await resolve({ doi: '10.1000/x' })).toMatchObject({ paper: { id: 'pmid-7' } })
  })
  it('knows arXiv’s addresses and DOIs, but not the same digits elsewhere', async () => {
    const arxiv = () => new Response('<feed><entry><id>http://arxiv.org/abs/2401.12345v1</id><published>2024-01-03T00:00:00Z</published><title>On arXiv</title></entry></feed>')
    expect(arxivIn({ url: 'https://arxiv.org/pdf/2401.12345v2' })).toBe('2401.12345v2')
    expect(arxivIn({ url: 'https://arxiv.org/abs/hep-th/0601001?x=1' })).toBe('hep-th/0601001')
    expect(arxivIn({ arxiv: '2401.12345' })).toBe('2401.12345')
    expect(arxivIn({ url: 'https://notarxiv.org/abs/2401.12345' })).toBeUndefined()
    sources({ 'arxiv.org/api': arxiv })
    expect(await resolve({ doi: '10.48550/arXiv.2401.12345' })).toMatchObject({ paper: { id: 'arxiv-2401.12345' } })
    const asked = sources({ 'arxiv.org/api': arxiv, 'https://doi.org': () => new Response('', { status: 404 }) })
    expect(await resolve({ doi: '10.1016/j.cell.2401.12345' })).toMatchObject({ reason: expect.stringContaining('10.1016/j.cell.2401.12345') })
    expect(asked.some((url) => url.includes('arxiv.org'))).toBe(false)
  })
  it('falls back on the DOI’s own record', async () => {
    sources({ 'https://doi.org': () => Response.json({ type: 'proceedings-article', title: 'A talk', author: [{ given: 'Ada', family: 'Lovelace' }], issued: { 'date-parts': [[1987, 3]] }, 'container-title': 'Proc. X' }) })
    expect(await resolve({ doi: '10.1000/talk', url: 'https://example.org/talk' })).toMatchObject({ paper: {
      journal: 'manual', title: 'A talk', authors: ['Ada Lovelace'], firstAuthorFamily: 'Lovelace', date: '1987-03', feedType: 'Conference paper', journalName: 'Proc. X', storedDOI: '10.1000/talk' } })
  })
  it('says when a service couldn’t be asked, rather than adding a poorer record', async () => {
    const asked = sources({ ncbi: () => new Response('', { status: 400 }), europepmc: () => new Response('', { status: 400 }) })
    expect(await resolve({ doi: '10.1000/x' })).toMatchObject({ reason: expect.stringContaining('couldn’t be looked up') })
    expect(asked.some((url) => url.startsWith('https://doi.org'))).toBe(false)
  })
  it('reads the page once, but never one on this computer or network', async () => {
    const page = () => new Response('<meta name="citation_doi" content="10.1000/x">')
    const found = () => Response.json({ esearchresult: { idlist: ['7'] } })
    sources({ 'example.org': page, esearch: found, efetch: pubmed })
    expect(await resolve({ url: 'https://example.org/paper' })).toMatchObject({ paper: { id: 'pmid-7' } })
    const asked = sources({})
    for (const url of ['http://localhost:3000/', 'http://192.168.1.1/', 'http://[::1]/', 'http://2130706433/', 'http://nas.local/', 'https://example.org/x.pdf', 'file:///etc/passwd']) {
      expect(await resolve({ url })).toMatchObject({ reason: expect.stringContaining('doesn’t say') })
    }
    expect(asked).toEqual([])
  })
})

describe('adding it', () => {
  const setUp = () => {
    const home = mkdtempSync(join(tmpdir(), 'browser-'))
    const file = <T extends object>(name: string) => new JsonFile<T>(join(home, name))
    const library = new Library({ folder: file('f'), collection: file('c'), reading: file('r') }, async () => {})
    return { library, browser: new BrowserAdd(library) }
  }
  it('collects it once, and brings back one being removed', async () => {
    sources({ efetch: pubmed })
    const { library, browser } = setUp()
    await browser.receive({ pmid: '7' })
    expect(browser.view).toMatchObject({ paper: 'pmid-7', existed: false })
    library.toggleRemoving('pmid-7')
    await browser.receive({ pmid: '7' })
    expect(browser.view).toMatchObject({ paper: 'pmid-7', existed: true })
    expect(library.collection).toMatchObject({ papers: [{ id: 'pmid-7' }], removing: {} })
  })
  it('adds nothing when cancelled, but does when another one takes over', async () => {
    sources({ efetch: pubmed })
    const { library, browser } = setUp()
    const first = browser.receive({ pmid: '7' })
    browser.close(1)
    await first
    expect([library.collection.papers.length, browser.view]).toEqual([0, undefined])
    await Promise.all([browser.receive({ pmid: '7' }), browser.receive({ title: 'Nothing here' })])
    expect(library.collection.papers).toHaveLength(1)
    expect(browser.view).toMatchObject({ problem: expect.any(String), canAddPage: false })
  })
  it('adds the page itself only when asked', async () => {
    sources({ 'example.org': () => new Response('<p>') })
    const { library, browser } = setUp()
    await browser.receive({ title: 'A blog post', url: 'https://example.org/post' })
    expect(library.collection.papers).toEqual([])
    browser.addPage()
    expect(library.collection.papers).toMatchObject([{ title: 'A blog post', link: 'https://example.org/post', journalName: 'example.org' }])
  })
})
