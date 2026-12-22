import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setFetch } from '../src/core/http'
import { draftLink, draftProblem, emptyDraft, findDois, manualPaper, prefilled, readingOf, sameTitle, titleIsIn, typedArxivIds, typedDois } from '../src/core/imports'
import { identify, searchArXivFields, searchPreprintFields, searchPubMedFields } from '../src/core/importSearch'
import { Fetched } from '../src/main/fetched'
import { Folder } from '../src/main/folder'
import { Imports } from '../src/main/imports'
import { Library } from '../src/main/library'
import { JsonFile } from '../src/main/store'
import type { PdfAbout } from '../src/pdf/types'
import { newEngine } from './fixture'
import { makePdf } from './makePdf'

afterEach(() => setFetch((url, init) => fetch(url, init)))

const about = (extra: Partial<PdfAbout> = {}): PdfAbout => ({ title: '', author: '', subject: '', keywords: '', created: '', text: '', ...extra })
const fields = { title: '', author: '', journal: '', doi: '', pmid: '' }
const xml = (pmid: string, title: string, doi: string) => `<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID>${pmid}</PMID><Article><ArticleTitle>${title}</ArticleTitle></Article></MedlineCitation>
  <PubmedData><ArticleIdList><ArticleId IdType="doi">${doi}</ArticleId></ArticleIdList></PubmedData></PubmedArticle></PubmedArticleSet>`
const arxiv = (id: string, title: string) => `<feed><entry><id>http://arxiv.org/abs/${id}v1</id><published>2024-01-03T00:00:00Z</published><title>${title}</title></entry></feed>`
const TITLE = 'Copper drives mitochondrial respiration in cells'

describe('reading ids', () => {
  it('finds DOIs, the labelled ones first', () => {
    expect(findDois('see 10.1000/ref. and (doi:10.1016/S0092-8674(23)00123-4).')).toEqual(['10.1016/S0092-8674(23)00123-4', '10.1000/ref'])
    expect(typedDois('https://doi.org/10.1/a, doi:10.2/b; dx.doi.org/10.3/c. nonsense')).toEqual(['10.1/a', '10.2/b', '10.3/c'])
  })
  it('takes arXiv ids only when they’re marked', () => {
    expect(readingOf(about({ text: 'arXiv:2401.12345v2 [cs.LG] and 2402.00001' }), 'x.pdf').arxivIds).toEqual(['2401.12345'])
    expect(readingOf(about(), '2401.12345v3.pdf').arxivIds).toEqual(['2401.12345'])
    expect(typedArxivIds('2401.12345v2, arXiv:2401.00002 https://arxiv.org/abs/hep-th/0601001 10.48550/arXiv.2401.00003')).toEqual(['2401.12345v2', '2401.00002', 'hep-th/0601001', '2401.00003'])
    expect(typedArxivIds('10.1038/2401.12345')).toEqual([])
  })
  it('compares titles', () => {
    const reading = readingOf(about({ title: 'Microsoft Word - draft of a new paper', text: 'Copper drives mito-\r\nchondrial respi\u00ADration in ﬁne cells' }), 'x.pdf')
    expect(reading.title).toBeUndefined()
    expect(titleIsIn(TITLE, reading)).toBe(true)
    expect(titleIsIn('Zinc drives nuclear respiration', reading)).toBe(false)
    expect(sameTitle('A β-catenin study.', 'a β catenin Study')).toBe(true)
    expect(sameTitle('Copper in cells', 'Copper in mouse cells and tissue')).toBe(false)
  })
  it('reads them from a PDF', async () => {
    const pdf = makePdf(undefined, 1, ['Copper drives', 'doi:10.1000/x'], `/Title (${TITLE}) /Author (Ada Lovelace and Bob) /CreationDate (D:20230405)`)
    const found = (await newEngine()).about(pdf)
    expect(found).toMatchObject({ title: TITLE, author: 'Ada Lovelace and Bob', created: 'D:20230405' })
    expect(prefilled({ ...emptyDraft(), doi: 'mine' }, found, 'x.pdf')).toMatchObject({ title: TITLE, authors: 'Ada Lovelace; Bob', date: '2023', doi: 'mine' })
    expect(readingOf(found, 'x.pdf').dois).toEqual(['10.1000/x'])
  })
})

describe('searching', () => {
  const asked: URL[] = []
  const answerWith = (body: () => Response) => { asked.length = 0; setFetch(async (url, init) => { asked.push(new URL(`${url}${init?.body ? `?${init.body}` : ''}`)); return body() }) }
  it('combines the fields', async () => {
    const all = { title: 'the T-cell', author: 'Jared Rutter', journal: '', doi: '10.1/a 10.2/b', pmid: '' }
    answerWith(() => Response.json({}))
    await searchPubMedFields({ ...all, journal: 'Mol Cell' })
    expect(asked[0].searchParams.get('term')).toBe('T-cell[ti] AND Jared Rutter[au] AND "Mol Cell"[jour] AND (10.1/a[doi] OR 10.2/b[doi])')
    expect(asked[0].searchParams.get('sort')).toBe('relevance')
    await searchPreprintFields(all)
    expect(asked[1].searchParams.get('query')).toBe('TITLE:the AND TITLE:"T-cell" AND AUTH:"Jared Rutter" AND (DOI:"10.1/a" OR DOI:"10.2/b") AND SRC:PPR AND PUBLISHER:("bioRxiv" OR "medRxiv")')
    answerWith(() => new Response('<feed/>'))
    await searchArXivFields(all)
    expect(asked[0].searchParams.get('search_query')).toBe('ti:"T-cell" AND au:"Jared Rutter"')
  })
  it('skips sources that can’t have it', async () => {
    answerWith(() => Response.json({}))
    expect(await searchPreprintFields({ ...fields, title: 'x', journal: 'Cell' })).toEqual([])
    expect(await searchArXivFields({ ...fields, doi: '10.1/a' })).toEqual([])
    expect(asked).toEqual([])
  })
  it('keeps PubMed’s order', async () => {
    answerWith(() => Response.json({ resultList: { result: [{ title: 'B', pmid: '2' }, { title: 'A', pmid: '1' }] } }))
    expect((await searchPubMedFields({ ...fields, pmid: 'PMID: 1, 2' })).map((p) => p.title)).toEqual(['A', 'B'])
  })
})

describe('identifying PDFs', () => {
  const reading = (text: string, extra: Partial<PdfAbout> = {}) => readingOf(about({ text, ...extra }), 'x.pdf')
  /** A PubMed that has the paper under 10.1000/x, and an arXiv that has it as 2401.12345. */
  const sources = (title: string) => setFetch(async (url, init) => {
    if (url.includes('esearch')) return Response.json({ esearchresult: { idlist: String(init!.body).includes('10.1000%2Fx') ? ['7'] : [] } })
    if (url.includes('efetch')) return new Response(xml('7', title, '10.1000/x'))
    if (url.includes('arxiv')) return new Response(arxiv('2401.12345', title))
    return Response.json({})
  })
  it('goes by DOI, if the title is there too', async () => {
    sources(TITLE)
    expect(await identify(reading(`${TITLE} doi:10.1000/x`))).toMatchObject({ paper: { id: 'pmid-7' } })
    expect(await identify(reading('Something else entirely doi:10.1000/x'))).toEqual({ reason: 'Found DOI 10.1000/x, but that paper’s title isn’t on this PDF’s first pages.' })
    expect(await identify(reading('Something doi:10.9000/zz'))).toMatchObject({ reason: expect.stringContaining('DOI 10.9000/zz isn’t in PubMed') })
    expect(await identify(reading(''))).toMatchObject({ reason: expect.stringContaining('scanned') })
  })
  it('goes by arXiv id', async () => {
    sources(TITLE)
    expect(await identify(reading(`${TITLE} arXiv:2401.12345v1`))).toMatchObject({ paper: { id: 'arxiv-2401.12345' } })
  })
  it('says when a service couldn’t be asked', async () => {
    setFetch(async () => new Response('', { status: 400 }))
    expect(await identify(reading(`${TITLE} doi:10.1000/x`))).toMatchObject({ reason: expect.stringContaining('couldn’t be looked up') })
  })
})

describe('papers added by hand', () => {
  it('are checked and tidied', () => {
    const draft = { ...emptyDraft(), title: ' My  report ', authors: 'Lovelace, Ada; Bob\nCyd', date: '2024/03', link: 'nasa.gov/x', doi: 'https://doi.org/10.1/x' }
    expect(draftProblem(draft)).toBeUndefined()
    expect(manualPaper(draft, new Date())).toMatchObject({
      journal: 'manual', title: 'My report', authors: ['Lovelace, Ada', 'Bob', 'Cyd'], firstAuthorFamily: 'Lovelace', date: '2024-03',
      journalName: 'Technical report', storedDOI: '10.1/x', link: 'https://nasa.gov/x',
    })
    expect([draftProblem(emptyDraft()), draftProblem({ ...draft, date: '2024-13' }), draftProblem({ ...draft, link: 'file:///etc/x' })]).toEqual(['title', 'date', 'link'])
    expect(draftLink('javascript:alert(1)')).toBeUndefined()
  })
})

describe('the import list', () => {
  const setUp = async () => {
    const home = mkdtempSync(join(tmpdir(), 'imports-'))
    const file = <T extends object>(name: string) => new JsonFile<T>(join(home, name))
    const library = new Library({ folder: file('f'), collection: file('c'), reading: file('r') }, async () => {})
    await library.use(new Folder(join(home, 'Folder')))
    const fetched = new Fetched(join(home, 'Fetched'))
    const imports = new Imports(join(home, 'Importing'), library, fetched)
    const pdf = (name: string, text = name) => { const path = join(home, name); writeFileSync(path, `%PDF-1.7 ${text}`); return path }
    return { home, library, fetched, imports, pdf }
  }
  const answers = () => setFetch(async (url) => {
    if (url.includes('esearch')) return Response.json({ esearchresult: { idlist: ['7'] } })
    if (url.includes('efetch')) return new Response(xml('7', TITLE, '10.1000/x'))
    return Response.json({ resultList: { result: [{ title: TITLE, pmid: '7', isOpenAccess: 'Y', pmcid: 'PMC1' }] } })
  })
  const known = about({ text: `${TITLE} doi:10.1000/x` })

  it('adds a PDF with its paper, and gives it to one collected without', async () => {
    answers()
    const { library, fetched, imports, pdf } = await setUp()
    const [id] = await imports.list([pdf('one.pdf')])
    await imports.identify(id, known)
    const [row] = imports.view().pdfs
    expect(row.paper).toMatchObject({ id: 'pmid-7', copy: undefined })
    const [paper] = imports.papers()
    expect(fetched.has(paper)).toBe(true)
    library.add({ ...paper, id: 'mine', storedDOI: '10.1000/X' })
    expect(imports.view().pdfs[0].paper!.copy).toMatchObject({ saved: false })
    expect(await imports.addAll()).toEqual([])
    expect(library.collection.papers.map((p) => p.id)).toEqual(['mine'])
    expect(library.isSaved(library.collection.papers[0])).toBe(true)
    await imports.add(id)   // again does nothing
  })

  it('never replaces a fetched PDF, which may have marks', async () => {
    answers()
    const { library, fetched, imports, pdf } = await setUp()
    const [first] = await imports.list([pdf('one.pdf', 'one')])
    await imports.identify(first, known)
    const [paper] = imports.papers()
    writeFileSync(fetched.file(paper), '%PDF-1.7 marked')
    await imports.dismiss([first])
    const [second] = await imports.list([pdf('two.pdf', 'two')])
    await imports.identify(second, known)
    expect(readFileSync(fetched.file(paper), 'utf8')).toContain('marked')
    await imports.add(second)
    expect(readFileSync(library.folder!.file(paper), 'utf8')).toContain('two')
    await expect.poll(() => library.collection.papers[0]).toMatchObject({ isOpenAccess: true, pmcid: 'PMC1' })
  })

  it('keeps PDFs it can’t identify until they’re added by hand or cleared', async () => {
    const { home, library, imports, pdf } = await setUp()
    writeFileSync(join(home, 'page.pdf'), '<html>')
    const ids = await imports.list([pdf('report.pdf'), pdf('other.pdf'), join(home, 'page.pdf')])
    expect(ids).toHaveLength(2)
    for (const id of ids) await imports.identify(id, about())
    expect(imports.view().pdfs.map((p) => [p.name, p.kept, p.reason !== undefined])).toEqual([['report.pdf', true, true], ['other.pdf', true, true], ['page.pdf', false, true]])
    await imports.addManual({ ...emptyDraft(), title: 'My report', doi: '10.1/r' }, ids[0])
    expect(library.isSaved(library.collection.papers[0])).toBe(true)
    expect((await imports.addManual({ ...emptyDraft(), title: 'Again', doi: '10.1/R' }))?.title).toBe('My report')
    expect(library.collection.papers).toHaveLength(1)
    await imports.clearPdfs()
    expect(imports.view().pdfs).toEqual([])
    expect(existsSync(join(home, 'Importing', `${ids[1]}.pdf`))).toBe(false)
  })
})
