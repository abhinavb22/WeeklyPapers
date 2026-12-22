import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addPaper, emptyCollection, setLabel, toSwiftDate } from '../src/core/collection'
import { setFetch } from '../src/core/http'
import type { Paper } from '../src/core/papers'
import { defaultSettings, type Settings } from '../src/core/settings'
import { cloudService, merge, readDeviceFile, same, snapshot, spelled, stamp, stateOf, valueChanges, type Entry, type State, type Table } from '../src/core/sync'
import { Folder } from '../src/main/folder'
import { Library } from '../src/main/library'
import { JsonFile } from '../src/main/store'
import { devicesIn, Sync } from '../src/main/sync'
import { Weekly } from '../src/main/weekly'

const CASES = JSON.parse(readFileSync(join(import.meta.dirname, 'sync/cases.json'), 'utf8')) as {
  same: [string | null, string | null, boolean][]
  merge: { name: string; tables: Record<string, Entry>[] }[]
  stamp: { name: string; local: Record<string, string>; table: Record<string, Entry>; time: number }[]
}
const table = (entries: Record<string, Entry>): Table => new Map(Object.entries(entries))
const plain = (t: Table) => Object.fromEntries(t)
const paper = (id: string, extra: Partial<Paper> = {}): Paper => ({ id, journal: 'pubmed', title: `About ${id}`, authors: ['Ada Lovelace', 'A B'], date: '2026-01-02', isOpenAccess: false, ...extra })

beforeEach(() => setFetch(async () => { throw new Error('no network in tests') }))
const open: Sync[] = []
afterEach(async () => { for (const s of open.splice(0)) await s.finish(); setFetch((url, init) => fetch(url, init)) })

const temporary = () => mkdtempSync(join(tmpdir(), 'weekly-papers-sync-'))

/** One computer with this app. */
function computer(name: string, profile = temporary(), settings: Partial<Settings> = {}) {
  const file = <T extends object>(n: string) => new JsonFile<T>(join(profile, n))
  if (!existsSync(join(profile, 'settings.json'))) {
    writeFileSync(join(profile, 'settings.json'), JSON.stringify({ ...defaultSettings(), enabledJournals: [], topics: [], pubmedEnabled: false, biorxivEnabled: false, medrxivEnabled: false, arxivEnabled: false, ...settings }))
  }
  const library = new Library({ folder: file('folder.json'), collection: file('collection.json'), reading: file('reading-list.json') }, async (path) => rmSync(path, { recursive: true }))
  const weekly = new Weekly({ settings: file('settings.json'), data: file('weekly.json'), triage: file('triage.json'), people: file('people.json') }, { value: '', temporary: false, set() {} } as never, library)
  const sync = new Sync({ sync: file('sync.json'), ledger: file('sync-ledger.json') }, library, weekly, name, async (path) => rmSync(path))
  open.push(sync)
  return {
    profile, library, weekly, sync,
    titles: () => library.collection.papers.map((p) => p.id).sort(),
    join: async (path: string) => { await library.use(new Folder(path)); await sync.turn(true) },
    /** Closes it, once everything is saved. */
    quit: async () => { await sync.finish(); await weekly.saved(); open.splice(open.indexOf(sync), 1) },
  }
}
const ownFile = (path: string, c: { sync: Sync }) => readDeviceFile(readFileSync(join(path, '.weeklypapers/sync', `${c.sync.device}.json`), 'utf8'))!.table
function macFile(path: string, entries: Record<string, Entry>, device = 'MAC') {
  mkdirSync(join(path, '.weeklypapers/sync'), { recursive: true })
  writeFileSync(join(path, '.weeklypapers/sync', `${device}.json`), JSON.stringify({ format: 1, device, name: 'The Mac', updated: 100, entries }))
}

function runCases() {
  return {
    same: CASES.same.map(([a, b]) => same(a ?? undefined, b ?? undefined)),
    merge: CASES.merge.map(({ tables }) => {
      const [base, ...others] = tables.map(table), merged = merge(base, others)
      return { table: plain(merged), changes: [...valueChanges(base, merged)].sort() }
    }),
    stamp: CASES.stamp.map(({ local, table: before, time }) => {
      const t = table(before)
      const changed = stamp(new Map(Object.entries(local)), t, time, 'ME')
      return { table: plain(t), changed }
    }),
  }
}

describe('merging', () => {
  it('compares values as the Mac does', () => {
    expect(runCases().same).toEqual(CASES.same.map(([, , answer]) => answer))
  })
  it('keeps the newest, whatever the order', () => {
    const { merge: [newest, ties, joining] } = runCases()
    expect(newest).toMatchObject({ table: { a: { v: '2' }, b: { v: '1' }, gone: { t: 2 }, new: { v: 'n' } }, changes: ['a', 'gone', 'new'] })
    expect([ties.table.a.v, ties.table.b.v, joining.table['s|x'].v, joining.table['s|y'].v]).toEqual(['y', 'x', 's:first', 's:only here'])
    for (const { tables } of CASES.merge) {
      const all = tables.map(table)
      expect(plain(merge(new Map(), all.toReversed()))).toEqual(plain(merge(new Map(), all)))
    }
  })
  it('leaves what it doesn’t understand alone', () => {
    const unknown: Record<string, Entry> = {
      's|widgetSelection': { v: 'j:{"allThisWeek":true}', t: 1, d: 'MAC' }, 's|excludedFields': { v: 'j:["alchemy"]', t: 1, d: 'MAC' }, 'z|new': { v: '1', t: 1, d: 'MAC' },
      'c|x': { v: spelled({ paper: { ...paper('x'), journal: 'a-new-journal' } }), t: 1, d: 'MAC' }, 'r|y': { v: 'not JSON', t: 1, d: 'MAC' },
    }
    const t = table(unknown), state = stateOf(t, defaultSettings())
    expect(state.collection.papers).toEqual([])
    expect(stamp(snapshot({ ...state, settings: { ...state.settings, excludedFields: ['ecology'] } }, t), t, 50, 'ME')).toBe(false)
    expect(plain(t)).toEqual(unknown)
  })
  it('counts a change here as newer than what it changes, even when the clock is behind', () => {
    const t = table({ 'td|a': { v: '1', t: 1000, d: 'MAC' } })
    stamp(new Map(), t, 10, 'ME')
    expect(t.get('td|a')).toEqual({ t: 1000.001, d: 'ME' })
  })
  it('comes back the same from its own keys', () => {
    const collection = { ...setLabel(addPaper(emptyCollection(), paper('a', { storedDOI: '10.1/a' }), Date.UTC(2026, 1, 1)), 'AI:Bio|x', 'a', true), removing: { a: 5 } }
    const state: State = { collection, reading: [{ id: 'a', title: 't', journal: 'j', date: 'd', read: false, added: 5.5 }], triage: { later: [paper('l')], dismissed: ['d'], restored: ['r'] },
      settings: { ...defaultSettings(), titleFont: 'georgia', pubmedEnabled: false } }
    const t: Table = new Map()
    stamp(snapshot(state, t), t, 5, 'ME')
    expect(t.get('x|a')!.v).toBe('5.0')
    expect(t.has('s|topics')).toBe(false)   // the first ones, never touched
    const { reading, triage, settings, collection: c } = stateOf(t, defaultSettings())
    expect({ c, reading, triage, font: settings.titleFont, pubmed: settings.pubmedEnabled }).toEqual({ c: collection, reading: state.reading, triage: state.triage, font: 'georgia', pubmed: false })
  })
  it('knows the services’ folders', () => {
    expect(['/Users/a/Library/Mobile Documents/com~apple~CloudDocs/WP/', 'C:\\Users\\a\\iCloudDrive\\WP\\', '/Users/a/Library/CloudStorage/GoogleDrive-a@b.c/My Drive/WP/', 'C:\\Users\\a\\OneDrive - School\\WP\\', '/home/a/Dropbox/WP/', '/home/a/Papers/'].map(cloudService))
      .toEqual(['iCloud Drive', 'iCloud Drive', 'Google Drive', 'OneDrive', 'Dropbox', undefined])
  })
})

describe('two computers', () => {
  it('combine what they had, then agree on every change', async () => {
    const path = temporary()
    const a = computer('A', undefined, { titleFont: 'georgia' }), b = computer('B', undefined, { titleFont: 'iowan', proxyPrefix: 'https://b/?url=' })
    a.library.add(paper('pmid-1', { storedDOI: '10.1/same' })); a.library.setLabel(paper('pmid-1'), 'Mine', true)
    b.library.add(paper('s-1', { storedDOI: '10.1/SAME' })); b.library.setLabel(paper('s-1'), 'Theirs', true); b.library.toggleListed('s-1')
    b.library.add(paper('only-b'))
    await a.join(path)
    expect(await devicesIn(path, b.sync.device)).toEqual(['A'])
    await b.join(path); await a.sync.now()
    for (const c of [a, b]) {
      expect(c.titles()).toEqual(['only-b', 'pmid-1'])   // the same paper once, by the name it had there first
      expect(c.library.collection.members).toEqual({ Mine: ['pmid-1'], Theirs: ['pmid-1'] })
      expect(c.library.reading.map((i) => i.id)).toEqual(['pmid-1'])
      expect([c.weekly.state.settings.titleFont, c.weekly.state.settings.proxyPrefix]).toEqual(['georgia', 'https://b/?url='])
    }
    expect(a.sync.view().peers.map((p) => p.name)).toEqual(['B'])

    // Both change things before hearing from each other.
    await a.library.remove(a.library.collection.papers.find((p) => p.id === 'only-b')!)
    a.weekly.changeSettings({ emailSubject: 'From A' })
    b.library.toggleRead('pmid-1')
    b.weekly.toggleDismissed('news')
    b.weekly.changeSettings({ titleFont: 'charter' })   // back to the default is a choice too
    await b.sync.now(); await a.sync.now(); await b.sync.now()
    for (const c of [a, b]) {
      expect([c.titles(), c.library.reading[0].read, c.weekly.state.triage.dismissed]).toEqual([['pmid-1'], true, ['news']])
      expect([c.weekly.state.settings.emailSubject, c.weekly.state.settings.titleFont]).toEqual(['From A', 'charter'])
    }
    expect(plain(ownFile(path, a))).toEqual(plain(ownFile(path, b)))
    // And then it's quiet.
    const before = plain(ownFile(path, a))
    await a.sync.now(); await b.sync.now(); await a.sync.now()
    expect(plain(ownFile(path, a))).toEqual(before)
  })

  it('share what was changed while one was off', async () => {
    const path = temporary(), a = computer('A'), b = computer('B')
    a.library.add(paper('x'))
    await a.join(path); await b.join(path)
    await b.quit()
    const later = computer('B', b.profile)
    later.library.add(paper('y'))
    a.library.toggleRemoving('x')
    await a.sync.now(); later.sync.start(); await later.sync.now(); await a.sync.now()
    expect([a.titles(), later.titles()]).toEqual([['x', 'y'], ['x', 'y']])
    expect(later.library.collection.removing).toHaveProperty('x')
  })
})

describe('with a Mac', () => {
  const widget: Entry = { v: 'j:{"allThisWeek":false,"topicIDs":[]}', t: 90, d: 'MAC' }
  it('keeps its settings, and gives way when joining', async () => {
    const path = temporary(), c = computer('PC', undefined, { titleFont: 'iowan' })
    macFile(path, { 's|widgetSelection': widget, 's|summarySource': { v: 's:ai', t: 0, d: 'MAC' }, 's|titleFont': { v: 's:georgia', t: 0, d: 'MAC' }, 'c|m': { v: spelled({ paper: paper('m'), added: 5 }), t: 0, d: 'MAC' } })
    await c.join(path)
    c.weekly.changeSettings({ emailBody: 'x' })
    await c.sync.now()
    const shared = ownFile(path, c)
    expect(shared.get('s|widgetSelection')).toEqual(widget)
    expect(shared.get('s|summarySource')!.v).toBe('s:ai')
    expect([c.titles(), c.weekly.state.settings.titleFont]).toEqual([['m'], 'georgia'])
    await c.quit()
    const again = computer('PC', c.profile)
    again.sync.start(); await again.sync.now()
    expect(ownFile(path, again).get('s|widgetSelection')).toEqual(widget)
  })

  it('waits to join until its file has arrived', async () => {
    const path = temporary(), c = computer('PC')
    c.library.add(paper('mine'))
    mkdirSync(join(path, '.weeklypapers/sync'), { recursive: true })
    writeFileSync(join(path, '.weeklypapers/sync/MAC.json'), '{"format":1,"dev')
    await c.join(path)
    expect(c.sync.view().problem).toMatch('still arriving')
    expect(readdirSync(join(path, '.weeklypapers/sync'))).toEqual(['MAC.json'])
    macFile(path, { 'td|a': { v: '1', t: 0, d: 'MAC' } })
    await c.sync.now()
    expect([c.sync.view().problem, c.weekly.state.triage.dismissed, c.titles()]).toEqual([undefined, ['a'], ['mine']])
    // Later on, a half-written file doesn't take anything away.
    writeFileSync(join(path, '.weeklypapers/sync/MAC.json'), '{"form')
    await c.sync.now()
    expect(c.weekly.state.triage.dismissed).toEqual(['a'])
  })

  it('doesn’t take a lost or damaged file for deletions', async () => {
    const path = temporary(), c = computer('PC')
    for (const id of ['a', 'b']) c.library.add(paper(id))
    c.weekly.toggleDismissed('d')
    await c.join(path); await c.quit()
    const before = plain(ownFile(path, c))
    writeFileSync(join(c.profile, 'collection.json'), '{"papers":[')
    rmSync(join(c.profile, 'triage.json'))
    const again = computer('PC', c.profile)
    expect(again.titles()).toEqual([])
    again.sync.start(); await again.sync.now()
    expect([again.titles(), again.weekly.state.triage.dismissed]).toEqual([['a', 'b'], ['d']])
    expect(plain(ownFile(path, again))).toEqual(before)
  })

  it('shares nothing it couldn’t save itself, or while the folder is away', async () => {
    const path = temporary(), c = computer('PC')
    await c.join(path)
    rmSync(path, { recursive: true })
    c.library.add(paper('a'))
    await c.sync.now()
    expect(c.sync.view().problem).toMatch('can’t be found')
    expect(existsSync(path)).toBe(false)
  })

  it('doesn’t collect a removed paper again because its PDF is still there', async () => {
    const path = temporary(), c = computer('PC'), p = paper('a', { firstAuthorFamily: 'Doe', journalName: 'Cell' })
    macFile(path, { 'c|a': { t: 50, d: 'MAC' } })
    await c.join(path)
    writeFileSync(c.library.folder!.file(p), '%PDF-')
    await c.library.tidy([p, paper('b')])
    expect(c.titles()).toEqual([])
    c.library.add(p)   // by hand it can be
    await c.sync.now()
    expect(ownFile(path, c).get('c|a')!.v).toBeDefined()
  })
})

// The Mac app's own code: compiled here, so only where there's a Swift compiler.
describe.skipIf(process.platform !== 'darwin' || process.env.CI)('with the Mac app’s own code', () => {
  let tool: string
  beforeEach(() => {
    if (tool) return
    tool = join(temporary(), 'mac')
    const app = join(import.meta.dirname, '../..')
    execFileSync('swiftc', ['-swift-version', '5', '-o', tool, join(import.meta.dirname, 'sync/main.swift'), ...['App/SyncMerge.swift', 'App/Models.swift', 'Shared/ReadingList.swift', 'Shared/Shared.swift'].map((f) => join(app, f))])
  }, 60_000)

  it('merges, compares and stamps the same', () => {
    const theirs = JSON.parse(execFileSync(tool, ['cases', join(import.meta.dirname, 'sync/cases.json')], { encoding: 'utf8' }))
    const ours = runCases()
    // Left out of the cases: two broken values, which Swift calls the same; and a clock that's behind, which stamp() makes up for here only.
    expect(ours).toEqual(theirs)
  })

  it('stays in step, without either sending the other’s changes back', async () => {
    const path = temporary(), state = join(temporary(), 'state.json'), c = computer('PC')
    const mac = (edits: Record<string, string | null> = {}) => JSON.parse(execFileSync(tool, ['mac', path, 'MAC', state, JSON.stringify(edits)], { encoding: 'utf8' })) as string[]
    const odd = paper('o/1', { title: 'A/B “é” 😀 <i>x</i> \u2028 \u007f \u001f "q" \\ \n\t', storedDOI: '10.1/o/1', link: 'https://x/y?a=1&b', authorDetails: [{ given: 'G', family: 'F', orcid: '0' }], pmid: undefined })
    mac({ 's|widgetSelection': 'j:{"allThisWeek":true,"topicIDs":[]}', 's|enabledJournals': 'j:["cell","nature"]', [`c|m`]: spelled({ paper: paper('m'), added: 800000000 }) })
    c.library.add(odd); c.library.toggleListed('o/1'); c.library.toggleRemoving('o/1'); c.library.setLabel(odd, 'AI:Bio', true)
    c.weekly.toggleLater('o/1')
    c.library.take({ collection: { ...c.library.collection, added: { ...c.library.collection.added, 'o/1': toSwiftDate(Date.UTC(2026, 0, 1)) } } })
    c.weekly.changeSettings({ topics: [{ id: '6F1D2C3B-0000-4000-8000-000000000001', name: 'T/x', keywords: 'a*, b' }], people: [{ id: '6F1D2C3B-0000-4000-8000-000000000002', lastName: 'Li', firstName: '', initials: 'B', affiliation: '' }] })
    await c.join(path)
    expect(c.titles()).toEqual(['m', 'o/1'])
    mac()
    expect(mac()).toEqual([])   // had it read any value differently, it would now send it back
    // Changes on both, one of them a deletion.
    c.library.toggleRead('o/1'); c.library.toggleRemoving('o/1')
    await c.sync.now()
    expect(mac({ 'c|m': null, 'td|z': '1' })).toEqual(['c|m', 'td|z'])
    await c.sync.now()
    expect([c.titles(), c.weekly.state.triage.dismissed, c.library.collection.removing]).toEqual([['o/1'], ['z'], {}])
    expect(mac()).toEqual([])
    await c.sync.now()
    const ours = plain(ownFile(path, c)), theirs = plain(readDeviceFile(readFileSync(join(path, '.weeklypapers/sync/MAC.json'), 'utf8'))!.table)
    expect(ours).toEqual(theirs)
    expect(ours['s|widgetSelection'].v).toBe('j:{"allThisWeek":true,"topicIDs":[]}')
  })
})
