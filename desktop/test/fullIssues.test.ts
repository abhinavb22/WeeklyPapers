import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { matchFullIssue } from '../src/core/fullIssue'
import type { Paper } from '../src/core/papers'
import { isoDay } from '../src/core/schedule'
import { FullIssues } from '../src/main/fullIssues'
import { unzipPdfs } from '../src/main/unzip'
import { writeZip } from '../src/main/zip'
import { makePdf } from './makePdf'

const paper = (id: string, title: string): Paper => ({ id, journal: 'cell', title, authors: [], date: '2026-01-02', isOpenAccess: false })
const atp = paper('j.cell.1', 'Mitochondrial ATP promotes T cell differentiation and memory'), swi = paper('j.cell.2', 'SWI/SNF-associated β-factors in ageing hearts of mice')
const ATP = 'Mitochondrial-ATP-promotes-T-cell-differentiation-.pdf'

let top: string, downloads: string, trashed: string[]
beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), 'weekly-papers-issue-'))
  downloads = join(top, 'Downloads'); mkdirSync(downloads)
  writeFileSync(join(top, 'a.pdf'), makePdf())
  trashed = []
})
afterEach(() => { vi.useRealTimers(); rmSync(top, { recursive: true }) })

const make = (issue = [atp, swi]) => new FullIssues(join(top, 'Full issues'), () => downloads, () => ({ issue, others: NONE }), async (path) => { trashed.push(path); rmSync(path, { recursive: true }) })
const NONE: Paper[] = []
const until = async (ready: () => boolean) => { for (let i = 0; !ready(); i++) { expect(i).toBeLessThan(150); await new Promise((done) => setTimeout(done, 50)) } }

it('matches files to titles, only when there’s one it can be', () => {
  const files = [ATP, 'SWI-SNF-associated-factors-.pdf', 'Mitochondrial.pdf', 'In-this-issue-and-more.pdf'].map((n) => ({ stem: n.slice(0, -4), path: n }))
  expect([...matchFullIssue([atp, swi], files).values()]).toEqual([ATP, 'SWI-SNF-associated-factors-.pdf'])
  expect(matchFullIssue([atp, paper('j.cell.3', `${atp.title}, again`)], files).size).toBe(0)
})

it('unzips PDFs by name only, and notices damage', async () => {
  const zip = join(top, 'x.zip'), out = join(top, 'out'), text = join(top, 'long.txt')
  mkdirSync(out)
  writeFileSync(text, 'x'.repeat(100_000))
  await writeZip(zip, [{ name: 'Cell Press_1/a.pdf', from: join(top, 'a.pdf') }, { name: '../../b.PDF', from: join(top, 'a.pdf') }, { name: 'Cell Press_1/read me.txt', from: text }, { name: '__MACOSX/._a.pdf', from: text }])
  expect(await unzipPdfs(zip, out)).toBe(2)
  expect(readdirSync(out).sort()).toEqual(['a.pdf', 'b.PDF'])
  expect(readFileSync(join(out, 'a.pdf'))).toEqual(readFileSync(join(top, 'a.pdf')))
  const bytes = readFileSync(zip)
  writeFileSync(zip, bytes.subarray(0, bytes.length - 60))
  await expect(unzipPdfs(zip, out)).rejects.toThrow('incomplete')
  bytes[120] ^= 1
  writeFileSync(zip, bytes)
  await expect(unzipPdfs(zip, out)).rejects.toThrow('damaged')
})

it('takes only an issue that comes after asking, and moves the download to the Trash', async () => {
  const arrived = join(downloads, 'Cell Press_20261127.zip')
  const issues = make()
  mkdirSync(join(downloads, 'Cell Press_other')); writeFileSync(join(downloads, 'unrelated.pdf'), 'x')   // with no PDFs, still unpacking
  issues.watch()
  expect(issues.view().watching).toBeGreaterThan(Date.now())
  await writeZip(join(top, 'made.zip'), [{ name: `Cell Press_20261127/${ATP}`, from: join(top, 'a.pdf') }])
  copyFileSync(join(top, 'made.zip'), arrived)
  await until(() => issues.view().watching === undefined)
  expect(trashed).toEqual([arrived])
  expect(readdirSync(downloads).sort()).toEqual(['Cell Press_other', 'unrelated.pdf'])
  expect(issues.view()).toMatchObject({ papers: 2, here: 1, problem: undefined, bundles: [{ name: 'Cell Press_20261127', pdfs: 1 }] })
  expect(issues.file(atp)).toContain(ATP)
  expect(issues.file(swi)).toBeUndefined()
}, 10_000)

it('deletes issues after 30 days', async () => {
  const issues = make(), old = isoDay(new Date(Date.now() - 32 * 86_400_000)), recent = isoDay(new Date(Date.now() - 20 * 86_400_000))
  for (const day of [old, recent]) { mkdirSync(join(top, 'Full issues', `${day} Cell Press_1`), { recursive: true }); copyFileSync(join(top, 'a.pdf'), join(top, 'Full issues', `${day} Cell Press_1`, ATP)) }
  await issues.look()
  expect(readdirSync(join(top, 'Full issues'))).toEqual([`${recent} Cell Press_1`])
  renameSync(issues.file(atp)!, join(top, 'gone.pdf'))
  expect(issues.file(atp)).toBeUndefined()
  await issues.deleteAll()
  expect(existsSync(join(top, 'Full issues', `${recent} Cell Press_1`))).toBe(false)
})
