import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  addPaper, daysLeft, deleteLabel, emptyCollection, expired, labelName, labelsOf, mergeCollections, moveUnread, removePaper, renameLabel, setLabel, sortedLabels,
  toggleListed, toggleRead, toggleRemoving, toSwiftDate, type ReadingItem,
} from '../src/core/collection'
import type { Paper } from '../src/core/papers'
import { parsePubMed } from '../src/core/pubmed'
import { Folder } from '../src/main/folder'
import { readPlist } from '../src/main/plist'
import { BACKUP } from './backup'

const paper = (id: string, extra: Partial<Paper> = {}): Paper => ({ id, journal: 'pubmed', title: id, authors: [], date: '2026-01-02', isOpenAccess: false, ...extra })
const NOW = Date.UTC(2026, 11, 21)
const DAY = 86_400_000

describe('PubMed records', () => {
  const record = (article: string) => parsePubMed(`<?xml version="1.0" ?><!DOCTYPE PubmedArticleSet PUBLIC "-//NLM//DTD" "x.dtd"><PubmedArticleSet><PubmedArticle><MedlineCitation><PMID Version="1">7</PMID><Article>${article}
    </Article><MedlineJournalInfo><MedlineTA>Mol Cell</MedlineTA></MedlineJournalInfo></MedlineCitation><PubmedData><ArticleIdList><ArticleId IdType="pmc">PMC1</ArticleId></ArticleIdList>
    <ReferenceList><Reference><ArticleIdList><ArticleId IdType="doi">10.1/other</ArticleId></ArticleIdList></Reference></ReferenceList></PubmedData></PubmedArticle></PubmedArticleSet>`)[0]

  it('keep the whole title and abstract around formatting', () => {
    const p = record(`<ArticleTitle>Role of <i>TP53</i> and Ca<sup>2+</sup> in <b><i>E. coli</i></b> cancer.</ArticleTitle>
      <Abstract><AbstractText Label="BACKGROUND AND AIMS">We study <i>TP53</i> &amp; more.</AbstractText><AbstractText>Plain.</AbstractText></Abstract>`)
    expect(p.title).toBe('Role of TP53 and Ca2+ in E. coli cancer')
    expect(p.crossrefAbstract).toBe('Background And Aims: We study TP53 & more. Plain.')
  })

  it('read names, dates and the paper’s own ids', () => {
    const p = record(`<Journal><JournalIssue><PubDate><Year>2022</Year><Month>Jul</Month></PubDate></JournalIssue></Journal><ArticleTitle>T</ArticleTitle><ELocationID EIdType="doi">10.1/ABC</ELocationID>
      <AuthorList><Author><LastName>Doe</LastName><ForeName>Jo</ForeName><Initials>J</Initials><Identifier Source="ORCID">https://orcid.org/0000-1</Identifier></Author><Author><CollectiveName>The Team</CollectiveName></Author></AuthorList>`)
    expect(p).toMatchObject({ id: 'pmid-7', authors: ['Jo Doe', 'The Team'], date: '2022-07', storedDOI: '10.1/abc', pmcid: 'PMC1', journalName: 'Mol Cell' })
    expect(p.authorDetails![0]).toEqual({ given: 'Jo', family: 'Doe', initials: 'J', orcid: '0000-1' })
  })
})

describe('Collections', () => {
  it('hold a paper once, whichever source it came from', () => {
    const c = addPaper(emptyCollection(), paper('pmid-7', { storedDOI: '10.1/A' }), NOW)
    expect(addPaper(c, paper('x', { pmid: '7' }), NOW)).toBe(c)
    expect(addPaper(c, paper('biorxiv-a', { storedDOI: '10.1/a' }), NOW)).toBe(c)
    expect(c.added['pmid-7']).toBe(toSwiftDate(NOW))
  })

  it('let removed papers go after a week', () => {
    const c = toggleRemoving(addPaper(emptyCollection(), paper('a'), NOW), 'a', NOW)
    expect([daysLeft(c.removing.a, NOW + DAY), expired(c, NOW + 6 * DAY), expired(c, NOW + 8 * DAY)]).toEqual([6, [], ['a']])
    expect(toggleRemoving(c, 'a', NOW).removing).toEqual({})
    expect(removePaper(c, 'a')).toEqual(emptyCollection())
  })

  it('combine without losing labels', () => {
    const mine = setLabel(addPaper(emptyCollection(), paper('x', { storedDOI: '10.1/a' }), NOW), 'Mine', 'x', true)
    const theirs = setLabel(addPaper(addPaper(emptyCollection(), paper('y', { storedDOI: '10.1/a' }), 0), paper('z'), 0), 'Theirs', 'y', true)
    const both = mergeCollections(mine, theirs)
    expect(both.papers.map((p) => p.id)).toEqual(['x', 'z'])
    expect(labelsOf(both, 'x')).toEqual(['Mine', 'Theirs'])
  })
})

describe('labels', () => {
  const start = () => setLabel(setLabel(addPaper(emptyCollection(), paper('a'), NOW), 'AI:Biology:Boltz', 'a', true), 'Lab 10', 'a', true)

  it('make their groups, sorted like the Mac’s', () => {
    expect(start().labels).toEqual(['AI', 'AI:Biology', 'AI:Biology:Boltz', 'Lab 10'])
    expect(sortedLabels(['Lab 10', 'lab 2', 'A:b'])).toEqual(['A', 'A:b', 'lab 2', 'Lab 10'])
  })

  it('reuse existing spelling and clean what was typed', () => {
    expect(labelName(start(), ' ai:biology: ..new/one ')).toBe('AI:Biology:new-one')
    expect(labelName(start(), ' : ')).toBeUndefined()
  })

  it('move with everything inside, and merge', () => {
    expect(renameLabel(start(), 'AI:Biology', 'Tools').labels).toEqual(['Lab 10', 'Tools', 'Tools:Boltz'])
    expect(renameLabel(start(), 'AI', 'ai').labels).toEqual(['ai', 'ai:Biology', 'ai:Biology:Boltz', 'Lab 10'])
    expect(renameLabel(start(), 'AI', 'AI:Deep').labels).toEqual(start().labels)
    const merged = renameLabel(start(), 'AI:Biology:Boltz', 'lab 10')
    expect([merged.labels, labelsOf(merged, 'a')]).toEqual([['Lab 10'], ['Lab 10']])
    expect(deleteLabel(start(), 'AI').labels).toEqual(['Lab 10'])
  })
})

it('the reading list keeps unread papers first, in order', () => {
  const ids = (list: ReadingItem[]) => list.map((i) => i.id + (i.read ? '✓' : ''))
  let list = ['a', 'b', 'c'].reduce<ReadingItem[]>((l, id) => toggleListed(l, paper(id), NOW), [])
  list = toggleRead(list, 'a')
  expect(ids(list)).toEqual(['b', 'c', 'a✓'])
  expect(ids(moveUnread(list, 'c', 'b'))).toEqual(['c', 'b', 'a✓'])
  expect(ids(moveUnread(list, 'c'))).toEqual(['c', 'b', 'a✓'])
  expect(ids(toggleRead(list, 'a'))).toEqual(['b', 'c', 'a'])
  expect(ids(toggleListed(list, paper('b'), NOW))).toEqual(['c', 'a✓'])
})

describe('the folder', () => {
  const newFolder = () => mkdtempSync(join(tmpdir(), 'weekly-papers-folder-'))

  it('reads the Mac’s backup but not what it’s about to delete', async () => {
    const path = newFolder()
    mkdirSync(join(path, '.weeklypapers'))
    writeFileSync(join(path, '.weeklypapers/backup.plist'), BACKUP)
    const backup = (await new Folder(path).backup())!
    expect(backup.collection.papers[0].title).toBe('Boltz test – α')
    expect(backup.collection.removing).toEqual({})
    expect(backup.settings).toEqual({ proxyPrefix: 'é', filteredDisplay: 'hide', arxivEnabled: false, topics: [{ id: 'T9', name: 'Folding', keywords: 'fold*' }] })
    expect(readPlist(BACKUP)).toMatchObject({ savedAt: new Date('2026-12-21T00:00:00Z'), groupDefaults: { n: 30, big: -5, x: 1.5 }, defaults: { proxyPrefix: 'é' } })
  })

  it('takes in PDFs only, never replacing one', async () => {
    const path = newFolder(), folder = new Folder(path), p = paper('a', { firstAuthorFamily: 'Doe', journalName: 'Mol Cell', title: 'A title' })
    await folder.prepare()
    writeFileSync(join(path, 'page.html'), '<html>')
    writeFileSync(join(path, 'real.pdf'), '%PDF-1.7 one')
    await expect(folder.save(p, join(path, 'page.html'))).rejects.toThrow('isn’t a PDF')
    expect(folder.isSaved(p)).toBe(false)
    await folder.save(p, join(path, 'real.pdf'))
    expect(folder.isSaved(p)).toBe(true)
    writeFileSync(join(path, 'real.pdf'), '%PDF-1.7 two')
    await expect(folder.save(p, join(path, 'real.pdf'))).rejects.toThrow()
    expect(readFileSync(join(path, 'Papers/Doe_2026_Mol-Cell_A-title.pdf'), 'utf8')).toBe('%PDF-1.7 one')
    expect(readdirSync(path).sort()).toEqual(['.weeklypapers', 'Papers', 'page.html', 'real.pdf'])
    expect(existsSync(join(path, '.weeklypapers/layout'))).toBe(true)
  })

  it('notices when it’s gone', async () => {
    await expect(new Folder(join(newFolder(), 'gone')).look()).rejects.toThrow()
  })
})
