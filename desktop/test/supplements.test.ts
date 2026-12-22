import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Paper } from '../src/core/papers'
import { freeName, looksLikeMain, pagePrefix } from '../src/core/supplements'
import { Folder } from '../src/main/folder'

const paper: Paper = { id: 'a', journal: 'pubmed', title: 'Mitochondrial <i>ATP</i> in cells', authors: [], firstAuthorFamily: 'Doe', date: '2026-01-02', isOpenAccess: false, journalName: 'Cell', storedDOI: '10.1/ABC' }
const about = (text: string) => ({ title: '', author: '', subject: '', keywords: '', created: '', text })

it('finds a name that’s free, whatever its case', () => {
  expect(freeName('data.csv', ['DATA.csv', 'data 2.csv'])).toBe('data 3.csv')
  expect([freeName('Folder', ['folder']), freeName('.env', ['.env']), freeName('a.tar.gz', [])]).toEqual(['Folder 2', '.env 2', 'a.tar.gz'])
})

it('says which pages are supplementary', () => {
  const pdf = (name: string) => ({ name, folder: false })
  expect([pagePrefix([pdf('a.pdf'), pdf('b.csv')], 'a.pdf'), pagePrefix([pdf('a.pdf'), pdf('b.pdf')], 'a.pdf')]).toEqual(['Suppl.', 'Suppl. a'])
})

it('tells a paper’s PDF by its DOI or title', () => {
  expect(looksLikeMain(paper, about('doi:10.1/abc'))).toBe(false)   // DOIs start with four digits
  expect(looksLikeMain({ ...paper, storedDOI: '10.1234/ABC' }, about('doi:10.1234/abc'))).toBe(true)
  expect(looksLikeMain(paper, about('MITOCHONDRIAL ATP IN CELLS'))).toBe(true)
  expect([looksLikeMain(paper, about('Supplementary Figures')), looksLikeMain(paper, about(' '))]).toEqual([false, undefined])
})

describe('the supplementary folder', () => {
  const setUp = async () => {
    const path = mkdtempSync(join(tmpdir(), 'weekly-papers-files-')), from = join(path, 'from')
    mkdirSync(join(from, 'Data'), { recursive: true })
    writeFileSync(join(from, 'a.csv'), '1'); writeFileSync(join(from, 'Data/in.txt'), 'x'); writeFileSync(join(from, 's.pdf'), '%PDF-supp'); writeFileSync(join(from, 'm.pdf'), '%PDF-main')
    const folder = new Folder(path)
    await folder.prepare()
    return { path, from, folder, names: () => folder.supplements(paper).map((f) => f.name) }
  }

  it('takes in files and folders, never replacing one', async () => {
    const { from, folder, names } = await setUp()
    await folder.addSupplements(paper, [join(from, 'a.csv'), join(from, 'Data'), join(from, 'a.csv')])
    expect(folder.supplements(paper)).toEqual([{ name: 'a 2.csv', folder: false, size: 1 }, { name: 'a.csv', folder: false, size: 1 }, { name: 'Data', folder: true }])
    expect(readFileSync(join(folder.supplementFolder(paper), 'Data/in.txt'), 'utf8')).toBe('x')
    await folder.addSupplements(paper, [join(folder.supplementFolder(paper), 'a.csv')])   // its own
    expect(names()).toHaveLength(3)
    await expect(folder.addSupplements(paper, [folder.path])).rejects.toThrow('holds your Papers folder')
  })

  it('swaps the main PDF and tidies up after itself', async () => {
    const { from, folder, names } = await setUp()
    await folder.save(paper, join(from, 'm.pdf'))
    await folder.addSupplements(paper, [join(from, 's.pdf')])
    await expect(folder.promote(paper, 's.pdf')).rejects.toThrow('already')
    await folder.demote(paper)
    expect([folder.isSaved(paper), names()]).toEqual([false, [basename(folder.file(paper)), 's.pdf']])
    await folder.promote(paper, 's.pdf')
    expect(readFileSync(folder.file(paper), 'utf8')).toBe('%PDF-supp')
    await folder.demote(paper)
    for (const n of names()) await folder.promote(paper, n).then(() => folder.demote(paper))
    expect(names()).toHaveLength(2)
    writeFileSync(join(folder.supplementFolder(paper), '.DS_Store'), '')
    expect(() => folder.supplement(paper, '../x')).toThrow('any more')
  })

  it('goes away when its last file does', async () => {
    const { from, folder } = await setUp()
    await folder.addSupplements(paper, [join(from, 's.pdf')])
    writeFileSync(join(folder.supplementFolder(paper), '.DS_Store'), '')
    await folder.promote(paper, 's.pdf')
    expect(existsSync(folder.supplementFolder(paper))).toBe(false)
    expect(readdirSync(join(folder.path, 'Papers'))).toEqual([basename(folder.file(paper))])
  })
})
