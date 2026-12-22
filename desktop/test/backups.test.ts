import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { outdated } from '../src/core/backup'
import { setFetch } from '../src/core/http'
import type { Paper } from '../src/core/papers'
import { defaultSettings } from '../src/core/settings'
import { Backups } from '../src/main/backups'
import { Folder } from '../src/main/folder'
import { Library } from '../src/main/library'
import { JsonFile } from '../src/main/store'
import { Weekly } from '../src/main/weekly'

const paper = (id: string): Paper => ({ id, journal: 'pubmed', title: `About ${id}`, authors: ['Ada Lovelace'], date: '2026-01-02', isOpenAccess: false })
const temporary = () => mkdtempSync(join(tmpdir(), 'weekly-papers-backup-'))
beforeEach(() => { setFetch(async () => { throw new Error('no network in tests') }); vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 1, 9) }) })
afterEach(() => { vi.useRealTimers(); setFetch((url, init) => fetch(url, init)) })
const nextDay = () => vi.setSystemTime(Date.now() + 86_400_000)

function open(profile = temporary(), device = 'PC') {
  const file = <T extends object>(n: string) => new JsonFile<T>(join(profile, n))
  if (!existsSync(join(profile, 'settings.json'))) writeFileSync(join(profile, 'settings.json'), JSON.stringify({ ...defaultSettings(), enabledJournals: [], pubmedEnabled: false, biorxivEnabled: false, medrxivEnabled: false, arxivEnabled: false }))
  const library = new Library({ folder: file('folder.json'), collection: file('collection.json'), reading: file('reading-list.json') }, async (p) => rmSync(p))
  const weekly = new Weekly({ settings: file('settings.json'), data: file('weekly.json'), triage: file('triage.json'), people: file('people.json') }, { value: '', temporary: false, set() {} } as never, library)
  return { profile, library, weekly, backups: new Backups(library, weekly, device, device), ids: () => library.collection.papers.map((p) => p.id).sort() }
}
const own = (path: string, device = 'PC') => readdirSync(join(path, '.weeklypapers/backups', device)).sort()

it('saves only changes, and keeps a copy of the last seven days that had some', async () => {
  const path = temporary(), c = open()
  await c.library.use(new Folder(path))
  c.library.add(paper('a'))
  await c.backups.save()
  const text = readFileSync(join(path, '.weeklypapers/backups/PC/latest.json'), 'utf8')
  vi.setSystemTime(Date.now() + 60_000)
  await c.backups.save()
  expect(readFileSync(join(path, '.weeklypapers/backups/PC/latest.json'), 'utf8')).toBe(text)
  c.library.add(paper('b'))
  await c.backups.save()
  expect(own(path)).toEqual(['latest.json'])   // the same day
  for (let i = 0; i < 9; i++) { nextDay(); c.library.add(paper(`day-${i}`)); await c.backups.save() }
  expect(own(path)).toHaveLength(8)
  expect(own(path)[0]).toMatch(/^2026-12-03 /)
  expect((await c.backups.list()).map((b) => b.papers)).toEqual([11, 10, 9, 8, 7, 6, 5, 4])
})

it('goes back, and back again', async () => {
  const path = temporary(), c = open()
  await c.library.use(new Folder(path))
  c.library.setLabel(paper('a'), 'Keep', true); c.library.toggleListed('a')
  c.library.add(paper('b')); c.library.toggleRemoving('b')
  c.weekly.toggleDismissed('d')
  c.weekly.changeSettings({ titleFont: 'georgia', rotationMinutes: 60, topics: [{ id: 'T', name: 'One', keywords: 'x' }] })
  await c.backups.save()
  nextDay()
  c.library.deleteLabel('Keep'); await c.library.remove(paper('a'))
  c.weekly.changeSettings({ titleFont: 'iowan', rotationMinutes: 15, topics: [] })
  await c.backups.save()
  vi.setSystemTime(Date.now() + 20 * 86_400_000)
  const [, earlier] = await c.backups.list()
  await c.backups.restore(earlier.id)
  expect([c.ids(), c.library.collection.members, c.library.reading.map((i) => i.id), c.weekly.state.triage.dismissed]).toEqual([['a', 'b'], { Keep: ['a'] }, ['a'], ['d']])
  expect(c.weekly.state.settings).toMatchObject({ titleFont: 'georgia', rotationMinutes: 60, topics: [{ id: 'T', name: 'One', keywords: 'x' }] })
  // The one with a ✕ has its week again.
  await c.library.tidy([])
  expect(c.ids()).toEqual(['a', 'b'])
  // What was there before is still to be had.
  const before = (await c.backups.list()).find((b) => b.papers === 1)!
  await c.backups.restore(before.id)
  expect([c.ids(), c.weekly.state.settings.titleFont]).toEqual([['b'], 'iowan'])
})

it('keeps what the app lost, and offers it only then', async () => {
  const path = temporary(), c = open()
  await c.library.use(new Folder(path))
  c.library.add(paper('a'))
  await c.backups.save(); await c.weekly.saved()
  // Nothing was ever dismissed or listed, so those files being missing means nothing.
  expect(await open(c.profile).backups.rescue()).toBeUndefined()
  writeFileSync(join(c.profile, 'collection.json'), '{"pap')
  const again = open(c.profile), offered = await again.backups.rescue()
  expect([again.ids(), offered?.papers]).toEqual([[], 1])
  again.library.add(paper('new'))   // before the answer
  await again.backups.save()
  await again.backups.restore(offered!.id)
  expect(again.ids()).toEqual(['a'])
})

it('keeps computers apart, and doesn’t mind files it can’t read', async () => {
  const path = temporary(), a = open(undefined, 'A'), b = open(undefined, 'B')
  for (const [c, id] of [[a, 'x'], [b, 'y']] as const) { await c.library.use(new Folder(path)); c.library.add(paper(id)); await c.backups.save() }
  expect((await a.backups.list()).map((i) => [i.name, i.here]).sort()).toEqual([['A', true], ['B', false]])
  writeFileSync(join(path, '.weeklypapers/backups/B/latest.json'), '{"format":1')
  mkdirSync(join(path, '.weeklypapers/backups/C'))
  writeFileSync(join(path, '.weeklypapers/backups/C/latest.json'), JSON.stringify({ format: 1, name: 'C', savedAt: 5, own: { rotationMinutes: 7 },
    entries: { 'c|z': '{"paper":{"id":"z","journal":"unknown"}}', 's|titleFont': 's:comic', 'l|Fine': '1' } }))
  const list = await a.backups.list()
  expect(list.map((i) => i.name)).toEqual(['A', 'C'])
  await a.backups.restore('C/latest.json')
  expect([a.ids(), a.library.collection.labels, a.weekly.state.settings.titleFont, a.weekly.state.settings.rotationMinutes]).toEqual([[], ['Fine'], 'charter', 30])
  await expect(a.backups.restore('../../x')).rejects.toThrow('isn’t there')
})

it('never makes a folder that’s away', async () => {
  const path = temporary(), c = open()
  await c.library.use(new Folder(path))
  rmSync(path, { recursive: true })
  c.library.add(paper('a'))
  await c.backups.save()
  expect([existsSync(path), c.backups.view().problem]).toEqual([false, undefined])
})

it('drops only days beyond the last seven', () => {
  const day = (d: number, t = '090000') => `2026-12-0${d} ${t}.json`
  expect(outdated([1, 2, 3, 4, 5, 6, 7, 8].map((d) => day(d)).concat(day(8, '100000')))).toEqual([day(1)])
})
