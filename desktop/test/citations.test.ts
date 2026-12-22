import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchCitation, readCitation, swiftJson, writeCitations, type CitationFormat } from '../src/core/citations'
import { addPaper, emptyCollection } from '../src/core/collection'
import { setFetch } from '../src/core/http'
import type { Paper } from '../src/core/papers'
import { Citations } from '../src/main/citations'
import { Folder } from '../src/main/folder'
import type { Library } from '../src/main/library'

afterEach(() => { setFetch((url, init) => fetch(url, init)); vi.useRealTimers() })

const paper = (id: string, extra: Partial<Paper> = {}): Paper => ({ id, journal: 'pubmed', title: 'A <i>title</i>', authors: ['Ada Lovelace'], date: '2026-01-02', isOpenAccess: false, storedDOI: `10.1/${id}`, ...extra })
const record = readCitation({
  id: 'a', type: 'journal-article', title: ['Mitochondrial <i>ATP</i> &amp; {more}.'], 'container-title': 'Nature', 'container-title-short': 'Nat.', volume: 633, issue: '8031', page: '923-931',
  author: [{ given: 'Jean-Luc', family: 'Bezwáda' }, { given: 'VK', family: 'Mootha' }], issued: { 'date-parts': [[2024, 9, 1]] }, DOI: '10.1/x', PMID: '39',
})
const one = (format: CitationFormat, c = record) => writeCitations([c], format)

describe('Citation formats', () => {
  it('follow each journal’s style', () => {
    expect(one('nature').text).toBe('Bezwáda, J.-L. & Mootha, V. K. Mitochondrial ATP & {more}. Nature 633, 923–931 (2024).')
    expect(one('hhmi').text).toBe('Bezwáda, J.-L. & Mootha, V. K. Mitochondrial ATP & {more}. (2024).')
    expect(one('science').text).toBe('J.-L. Bezwáda, V. K. Mootha, Mitochondrial ATP & {more}. Nature 633, 923–931 (2024).')
    expect(one('cell').text).toBe('Bezwáda, J.-L., and Mootha, V.K. (2024). Mitochondrial ATP & {more}. Nature 633, 923–931. https://doi.org/10.1/x.')
    expect(one('apa').text).toBe('Bezwáda, J.-L., & Mootha, V. K. (2024). Mitochondrial ATP & {more}. Nature, 633(8031), 923–931. https://doi.org/10.1/x')
    expect(one('nlm').text).toBe('Bezwáda J-L, Mootha VK. Mitochondrial ATP & {more}. Nat. 2024 Sep;633(8031):923-31. doi: 10.1/x. PMID: 39.')
  })
  it('keep italics and bold, and escape what the format reserves', () => {
    expect(one('nature').html).toContain('ATP &amp; {more}. <i>Nature</i> <b>633</b>, 923–931')
    expect(one('nature').rtf).toContain('Bezw\\u225?da, J.-L. & Mootha, V. K. Mitochondrial ATP & \\{more\\}. {\\i Nature} {\\b 633}, 923\\u8211?931')
    expect(one('bibtex').text).toContain('@article{bezwada2024mitochondrial,\n  author = {Bezwáda, Jean-Luc and Mootha, VK},\n  title = {{Mitochondrial ATP \\& \\{more\\}}},')
  })
  it('number or sort lists, and keep BibTeX keys apart', () => {
    const early = { ...record, author: [{ family: 'Abel' }] }
    expect(writeCitations([record, early], 'nature').text).toMatch(/^1\. Bezw.*\n2\. Abel\. .*\n$/)
    expect(writeCitations([record, early], 'apa').text).toMatch(/^Abel \(2024\).*\nBezw/)
    expect(writeCitations([record, record], 'bibtex').text).toContain('{bezwada2024mitochondrialb,')
  })
  it('write JSON as Swift does', () => {
    expect(swiftJson([{ b: 'x/y', A: [], c: undefined }])).toBe('[\n  {\n    "A" : [\n\n    ],\n    "b" : "x/y"\n  }\n]')
  })
})

describe('Looking up a DOI', () => {
  it('tells no record from no connection', async () => {
    setFetch(async () => new Response('', { status: 404 }))
    expect(await fetchCitation(paper('a'))).toBeUndefined()
    setFetch(async () => { throw new Error('offline') })
    await expect(fetchCitation(paper('a'))).rejects.toThrow()
  })
})

describe('citations.json', () => {
  const setUp = (papers: Paper[], content?: string) => {
    const path = mkdtempSync(join(tmpdir(), 'citations-'))
    const file = join(path, 'Citations', 'citations.json')
    if (content !== undefined) { mkdirSync(join(path, 'Citations')); writeFileSync(file, content) }
    let collection = emptyCollection()
    for (const p of papers) collection = addPaper(collection, p, 1)
    const library = { folder: new Folder(path), missing: false, collection, copyOf: (p: Paper) => library.collection.papers.find((c) => c.id === p.id) }
    const asked: string[] = []
    setFetch(async (url) => { asked.push(url); return new Response(JSON.stringify({ type: 'journal-article', title: 'Found', author: [{ family: 'B' }] })) })
    return { file, library, asked, citations: new Citations(library as unknown as Library), read: () => JSON.parse(readFileSync(file, 'utf8')) as { id: string }[] }
  }
  const other = { id: 'mac-only', source: 'doi', title: 'Mac', author: [{ family: 'A' }], 'x-new': 1 }

  it('gains papers collected here, loses ones removed here, and keeps the Mac’s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { library, citations, asked, read, file } = setUp([paper('a')], swiftJson([other]))
    citations.changed()
    await vi.advanceTimersByTimeAsync(2100)
    vi.useRealTimers()
    await vi.waitFor(() => expect(read().map((r) => r.id)).toEqual(['mac-only', 'a']))
    expect(read()[0]).toEqual(other)
    await citations.of([paper('a')])
    expect(asked).toEqual(['https://doi.org/10.1/a'])
    library.collection = { ...library.collection, papers: [] }
    citations.changed()
    await citations.saved()
    expect(readFileSync(file, 'utf8')).toBe(swiftJson([other]))
  })
  it('is left alone when it can’t be read or its folder is gone', async () => {
    const damaged = setUp([paper('a')], '[{"id": "a", ')
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await damaged.citations.of([paper('a')]))[0].title).toBe('Found')
    await damaged.citations.saved()
    expect(readFileSync(damaged.file, 'utf8')).toBe('[{"id": "a", ')
    errors.mockRestore()
    const gone = setUp([paper('a')])
    gone.library.missing = true
    await gone.citations.of([paper('a')])
    await gone.citations.saved()
    expect(existsSync(gone.file)).toBe(false)
  })
  it('isn’t written for papers outside Collections', async () => {
    const { citations, file } = setUp([])
    expect((await citations.of([paper('b')]))[0]).toMatchObject({ id: 'b', title: 'Found' })
    await citations.saved()
    expect(existsSync(file)).toBe(false)
  })
})
