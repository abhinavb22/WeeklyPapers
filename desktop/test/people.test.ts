import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptyCollection } from '../src/core/collection'
import { setFetch } from '../src/core/http'
import type { AuthorName, Paper } from '../src/core/papers'
import { authorFinder, isAuthor, validOrcid, type PeopleData, type Person } from '../src/core/people'
import { findPapers, pubMedQuery, searchOrcid } from '../src/core/peopleSearch'
import { addDays, isoDay, lastWeek } from '../src/core/schedule'
import { defaultSettings, type Settings } from '../src/core/settings'
import { emptyData, makeRows } from '../src/core/weekly'
import { People } from '../src/main/people'
import { JsonFile } from '../src/main/store'

afterEach(() => setFetch((url, init) => fetch(url, init)))

const ORCID = '0000-0002-1825-0097'
const person = (extra: Partial<Person> = {}): Person => ({ id: 'P', lastName: 'Lovelace', firstName: 'Ada', initials: '', affiliation: '', ...extra })
const author = (given: string, family: string, extra: Partial<AuthorName> = {}): AuthorName => ({ given, family, ...extra })
const paper = (id: string, extra: Partial<Paper> = {}): Paper => ({ id, journal: 'pubmed', title: id, authors: ['Ada Lovelace'], date: '2026-01-02', isOpenAccess: false, ...extra })
const record = (pmid: string, extra = {}) => ({ title: `Paper ${pmid}`, pmid, doi: `10.1/${pmid}`, firstPublicationDate: '2026-01-02', authorList: { author: [{ firstName: 'Ada B', lastName: 'Lovelace' }] }, ...extra })
const settingsWith = (people: Person[], extra: Partial<Settings> = {}): Settings => ({ ...defaultSettings(), topics: [], people, ...extra })
const europePMC = (...result: object[]) => Response.json({ resultList: { result } })

describe('matching authors', () => {
  it('goes by surname and first name, or initials', () => {
    const jose = person({ lastName: 'Gómez-Banoy', firstName: 'José Luis' })
    expect(isAuthor(jose, author('Jose L', 'Gomez Banoy'))).toBe(true)
    expect(isAuthor(jose, author('J.', 'Gómez-Banoy'))).toBe(true)
    expect(isAuthor(jose, author('Juan', 'Gómez-Banoy'))).toBe(false)
    expect(isAuthor(jose, author('', 'Gómez-Banoy'))).toBe(false)
    const byInitials = person({ lastName: 'Mootha', firstName: '', initials: 'V.K.' })
    expect(isAuthor(byInitials, author('Vamsi K', 'Mootha'))).toBe(true)
    expect(isAuthor(byInitials, author('Vamsi', 'Mootha', { initials: 'V' }))).toBe(false)
    expect(isAuthor(person({ lastName: '李' }), author('Ada', '王'))).toBe(false)
  })

  it('goes only by the iD for someone who has one', () => {
    const ada = person({ orcid: ORCID })
    expect(isAuthor(ada, author('A', 'Byron', { orcid: ORCID.replaceAll('-', '') }))).toBe(true)
    expect(isAuthor(ada, author('Ada', 'Lovelace'))).toBe(false)
    const found = { P: { for: '', papers: [], works: ['doi:10.1038/s1'], fetched: 0 } }
    expect(authorFinder([ada], found)(paper('s1', { journal: 'nature' }))).toEqual(['P'])
    expect(authorFinder([ada], found)(paper('s2', { journal: 'nature' }))).toEqual([])
  })

  it('checks iDs', () => {
    expect(validOrcid(` https://orcid.org/${ORCID} `)).toBe(ORCID)
    expect(validOrcid('000000021825 0097')).toBe(ORCID)
    expect(validOrcid('0000-0002-1694-233x')).toBe('0000-0002-1694-233X')
    expect(validOrcid('0000-0002-1825-0098')).toBeUndefined()
  })
})

describe('finding papers', () => {
  it('asks PubMed by name and leaves out namesakes', async () => {
    expect(pubMedQuery(person())).toBe('Lovelace, Ada*[fau]')
    expect(pubMedQuery(person({ firstName: '', initials: 'a.b.', affiliation: 'Broad' }))).toBe('("Lovelace AB"[au] AND "Broad"[ad])')
    let sent = new URLSearchParams()
    setFetch(async (url, init) => {
      if (url.includes('esearch')) { sent = new URLSearchParams(String(init!.body)); return Response.json({ esearchresult: { idlist: ['1', '2'] } }) }
      return europePMC(record('1'), record('2', { authorList: { author: [{ firstName: 'Adam', lastName: 'Lovelace' }] } }))
    })
    const ada = person()
    const { papers } = await findPapers(ada, settingsWith([ada]), new Map(), new Date())
    expect(papers.map((p) => p.id)).toEqual(['pmid-1'])
    expect([sent.get('term'), sent.get('mindate')]).toEqual(['Lovelace, Ada*[fau]', null])
  })

  it('asks Europe PMC and OpenAlex by iD', async () => {
    const asked: string[] = []
    setFetch(async (url) => {
      const { pathname, searchParams } = new URL(url)
      if (pathname.startsWith('/authors/')) return Response.json({ id: 'https://openalex.org/A1', orcid: `https://orcid.org/${ORCID}` })
      if (pathname === '/works') return Response.json({ results: [{ ids: { pmid: 'https://pubmed.ncbi.nlm.nih.gov/1' } }, { doi: 'https://doi.org/10.1/X', ids: {} }, { doi: 'https://doi.org/10.1038/s1' }] })
      asked.push(searchParams.get('query')!)
      return searchParams.get('query')!.startsWith('AUTHORID') ? europePMC(record('1')) : europePMC(record('9', { doi: '10.1/x' }))
    })
    const ada = person({ orcid: ORCID })
    const found = await findPapers(ada, settingsWith([ada], { peopleOpenAlex: true }), new Map(), new Date(), { from: new Date(2026, 0, 4), to: new Date(2026, 0, 10) })
    expect(found.papers.map((p) => p.id)).toEqual(['pmid-1', 'pmid-9'])
    expect(found.works).toContain('doi:10.1038/s1')
    expect(asked).toEqual([`AUTHORID:"${ORCID}" AND (SRC:MED OR SRC:PPR) AND FIRST_IDATE:[2026-01-04 TO 2026-01-10]`, '(DOI:"10.1/x" OR DOI:"10.1038/s1") AND (SRC:MED OR SRC:PPR)'])
  })

  it('keeps Europe PMC’s papers when OpenAlex has no such person or fails', async () => {
    const ada = person({ orcid: ORCID }), settings = settingsWith([ada], { peopleOpenAlex: true })
    let status = 404
    setFetch(async (url) => url.includes('openalex') ? new Response('', { status }) : europePMC(record('1')))
    expect(await findPapers(ada, settings, new Map(), new Date())).toMatchObject({ papers: [{ id: 'pmid-1' }], problem: undefined })
    status = 403
    expect(await findPapers(ada, settings, new Map(), new Date())).toMatchObject({ papers: [{ id: 'pmid-1' }], problem: 'OpenAlex returned HTTP 403' })
  })
})

it('finds iDs, preferring people who work at the place given', async () => {
  const name = (id: string) => ({ 'orcid-id': id, 'given-names': 'Ada', 'family-names': id })
  setFetch(async (url) => {
    if (url.includes('expanded-search')) {
      return Response.json(url.includes('affiliation-org-name') ? { 'num-found': 2, 'expanded-result': [name('studied'), name('works')] } : { 'num-found': 40, 'expanded-result': [name('other')] })
    }
    const job = (org: string, end: unknown = null) => ({ summaries: [{ 'employment-summary': { organization: { name: org }, 'end-date': end } }] })
    return Response.json({ 'affiliation-group': url.includes('/works/') ? [job('Old Place', { year: 1 }), job('Broad Institute')] : [] })
  })
  expect(await searchOrcid(person({ affiliation: 'broad' }))).toEqual({
    total: 40, pick: 'works',
    records: [{ orcid: 'works', name: 'Ada works', employers: ['Broad Institute', 'Old Place'], matchesAffiliation: true }, { orcid: 'other', name: 'Ada other', employers: [], matchesAffiliation: false }],
  })
})

describe('keeping up', () => {
  const newFile = () => new JsonFile<PeopleData>(join(mkdtempSync(join(tmpdir(), 'people-')), 'people.json'))

  it('fetches only who’s new, and forgets who’s removed', async () => {
    const ada = person({ orcid: ORCID }), bob = person({ id: 'B', lastName: 'Babbage', orcid: '0000-0002-1694-233X' })
    let settings = settingsWith([ada]), asked = 0
    setFetch(async (url) => { asked++; return url.includes('1694') ? europePMC(record('1'), record('2')) : europePMC(record('1')) })
    const file = newFile(), people = new People(file, () => settings)
    expect(await people.update(false)).toBe(true)
    expect(await people.update(false)).toBe(false)
    settings = settingsWith([ada, bob]); people.changed()
    await people.update(false)
    expect(asked).toBe(2)
    expect(people.papers.map((p) => people.authors(p))).toEqual([['P', 'B'], ['B']])
    settings = settingsWith([ada]); people.changed()
    expect(people.papers.map((p) => p.id)).toEqual(['pmid-1'])
    await file.saved()
    expect(new People(file, () => settings).papers).toHaveLength(1)
  })

  it('starts over when the search changes meanwhile, and says what failed', async () => {
    const ada = person({ orcid: ORCID })
    let settings = settingsWith([ada]), fail = false
    const people = new People(newFile(), () => settings)
    setFetch(async (url) => {
      if (fail) return new Response('', { status: 400 })
      if (settings.peopleRange === 'everything') { settings = settingsWith([ada], { peopleRange: 'years10' }); people.changed() }
      return europePMC(url.includes('FIRST_PDATE') ? record('2') : record('1'))
    })
    await people.update(false)
    expect(people.papers.map((p) => p.id)).toEqual(['pmid-2'])
    fail = true
    settings = settingsWith([ada], { peopleRange: 'years5' })
    await people.update(false)
    expect(people.error).toContain('Ada Lovelace (Europe PMC returned HTTP 400)')
    expect(people.papers).toHaveLength(1)
    fail = false
    expect(await people.update(false)).toBe(false)   // not within the hour
    expect(await people.update(true)).toBe(true)
    expect(people.error).toBeUndefined()
  })
})

it('puts last week’s papers in Weekly, and this week’s issues on the People page', () => {
  const data = emptyData()
  data.issues.nature = { journal: 'nature', volume: '1', number: '1', dateText: '', papers: [paper('s1', { journal: 'nature' }), paper('s2', { journal: 'nature', authors: ['Bob Babbage'] })] }
  const week = lastWeek(new Date())
  const papers = [paper('pmid-1', { indexed: isoDay(week.to) }), paper('pmid-2', { indexed: isoDay(addDays(week.from, -1)) }), paper('pmid-3', { storedDOI: '10.1038/s1' })]
  const settings = settingsWith([person()])
  const shelf = { collection: emptyCollection(), reading: [], isSaved: () => false, noteSummary: () => undefined }
  const rows = makeRows(data, settings, { later: [], dismissed: [], restored: [] }, shelf, { papers, authors: authorFinder(settings.people, {}) })
  expect(rows.weekly.map((r) => [r.id, r.people, r.newByPeople, r.onlyPeople])).toEqual([['s1', ['P'], false, false], ['s2', [], false, false], ['pmid-1', ['P'], true, true]])
  expect(rows.people.map((r) => r.id)).toEqual(['s1', 'pmid-1', 'pmid-2'])
})
