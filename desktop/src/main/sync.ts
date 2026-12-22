// Shares Collections, labels, the reading list, Dismissed, Come back later and settings with the user's other computers, through
// .weeklypapers/sync/ in their folder. Ported from App/FolderSync.swift; the rules are in core/sync.ts. PDFs, notes and citations
// are files in the folder already.
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  alignedWith, changedSettings, cloudService, isCollection, isReading, isSetting, isTriage, JOINING, merge, readDeviceFile, snapshot, STARTING, stamp, stateOf, valueChanges,
  type DeviceFile, type Entry, type State, type Table,
} from '../core/sync'
import { defaultSettings } from '../core/settings'
import { replaceFile } from './files'
import type { Library } from './library'
import type { JsonFile } from './store'
import type { Weekly } from './weekly'

const POLL_EVERY = 15_000
const WAIT_FOR_MORE = 3000

/** updated: ms, missing for one that joined without changing anything. */
export interface SyncView { on: boolean; name: string; service?: string; peers: { id: string; name: string; updated?: number }[]; last?: number; problem?: string }

/** folder: the one the entries belong to. */
interface Ledger { folder: string; updated: number; entries: Record<string, Entry> }
interface Peer { modified: number; size: number; file: DeviceFile; table: Table }
interface Files { sync: JsonFile<{ on: boolean; device: string }>; ledger: JsonFile<Ledger> }

const syncFolder = (root: string) => join(root, '.weeklypapers', 'sync')

/** Names of the files in there. iCloud leaves ".name.icloud" for one it hasn't brought down. */
async function deviceFiles(root: string): Promise<{ names: string[]; coming: boolean }> {
  const all = await readdir(syncFolder(root)).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return []; throw e })
  return { names: all.filter((n) => n.endsWith('.json') && !n.startsWith('.')), coming: all.some((n) => n.endsWith('.json.icloud')) }
}

/** The other devices that sync through a folder. */
export async function devicesIn(root: string, own: string): Promise<string[]> {
  const { names } = await deviceFiles(root)
  const files = await Promise.all(names.filter((n) => n !== `${own}.json`).map((n) => readFile(join(syncFolder(root), n), 'utf8').then(readDeviceFile, () => undefined)))
  return files.flatMap((f) => f && f.file.device !== own ? f.file.name : [])
}

export class Sync {
  onChange = () => {}
  on: boolean
  readonly device: string
  /** When the other devices' files were last taken in, in ms. */
  private last?: number
  private problem?: string
  private ledger: { folder: string; updated: number; table: Table }
  /** By file name. */
  private peers = new Map<string, Peer>()
  private published?: string
  private seen: unknown[] = []
  /** A state file that's gone or damaged looks like everything in it was deleted. Its part is taken from the ledger instead. */
  private lost: Set<string>
  private debounce?: NodeJS.Timeout
  private poll?: NodeJS.Timeout
  private running: Promise<void> = Promise.resolve()

  constructor(private files: Files, private library: Library, private weekly: Weekly, private name: string, private trash: (path: string) => Promise<void>) {
    const saved = files.sync.load()
    this.on = saved?.on ?? false
    this.device = saved?.device ?? randomUUID().toUpperCase()
    if (!saved?.device) files.sync.save({ on: this.on, device: this.device })
    const { folder = '', updated = 0, entries = {} } = files.ledger.load() ?? {}
    this.ledger = { folder, updated, table: new Map(Object.entries(entries)) }
    const { collection, reading } = library.found, { triage, settings } = weekly.found
    this.lost = new Set([...(collection ? [] : ['c', 'x', 'l', 'm']), ...(reading ? [] : ['r']), ...(triage ? [] : ['tl', 'td', 'tr']), ...(settings ? [] : ['s'])])
    library.wasRemoved = (p) => this.on && this.ledger.table.has(`c|${p.id}`) && this.ledger.table.get(`c|${p.id}`)!.v === undefined
    library.upToDate = () => !this.on || this.last !== undefined
    weekly.keepsDismissals = () => this.on
  }

  view(): SyncView {
    const devices = new Map<string, DeviceFile>()
    // Oldest first, so a conflict copy's older file gives way.
    for (const { file } of [...this.peers.values()].sort((a, b) => a.file.updated - b.file.updated)) if (file.device !== this.device) devices.set(file.device, file)
    return {
      on: this.on, name: this.name, service: this.library.folder && cloudService(`${this.library.folder.path}/`), last: this.last, problem: this.problem,
      peers: [...devices.values()].sort((a, b) => b.updated - a.updated).map((f) => ({ id: f.device, name: f.name, updated: f.updated > 1 ? f.updated * 1000 : undefined })),
    }
  }

  /** At launch, and when switched on. */
  start() {
    if (!this.on) return
    clearInterval(this.poll)
    this.poll = setInterval(() => void this.look(), POLL_EVERY)
    void this.now()
  }

  async turn(on: boolean) {
    if (on === this.on) return
    this.on = on
    this.files.sync.save({ on, device: this.device })
    clearInterval(this.poll)
    clearTimeout(this.debounce)
    this.debounce = this.last = this.problem = undefined
    this.peers.clear()
    if (on) this.start()
    this.onChange()
    await this.running
  }

  /** Something may have changed here: syncs a few seconds after the last change. */
  changed() {
    if (!this.on || this.state().every((s, i) => s === this.seen[i])) return
    this.seen = this.state()
    clearTimeout(this.debounce)
    this.debounce = setTimeout(() => void this.now(), WAIT_FOR_MORE)
  }

  /** The app replaces these when they change. */
  private state = (): unknown[] => [this.library.folder, this.library.collection, this.library.reading, this.weekly.state.triage, this.weekly.state.settings]

  /** One after another. */
  now(): Promise<void> {
    clearTimeout(this.debounce)
    this.debounce = undefined
    return this.running = this.running.then(() => this.sync()).catch((e: Error) => { this.report(`Couldn’t sync: ${e.message}`) })
  }

  /** What's still to be shared, when quitting. */
  async finish() {
    clearInterval(this.poll)
    if (this.debounce) await this.now()
    await this.running
    await Promise.all([this.files.sync.saved(), this.files.ledger.saved()])
  }

  private report(problem?: string) {
    if (problem === this.problem) return
    this.problem = problem
    this.onChange()
  }

  /** Whether another device's file came, changed or went. */
  private async look() {
    const { folder } = this.library
    if (!folder) return
    const changed = this.problem !== undefined || await deviceFiles(folder.path).then(async ({ names }) => {
      const others = names.filter((n) => n !== `${this.device}.json`)
      if (others.length !== this.peers.size) return true
      const times = await Promise.all(others.map(async (n) => {
        const known = this.peers.get(n), { mtimeMs, size } = await stat(join(syncFolder(folder.path), n))
        return known?.modified === mtimeMs && known.size === size
      }))
      return times.includes(false)
    }).catch(() => true)
    if (changed) await this.now()
  }

  /** Reads the files that changed. missing: ones that are there but can't be read, such as half-downloaded ones. */
  private async readPeers(root: string): Promise<{ missing: boolean; newer?: string }> {
    const { names, coming } = await deviceFiles(root)
    let missing = coming, newer: string | undefined
    const others = names.filter((n) => n !== `${this.device}.json`)
    for (const name of this.peers.keys()) if (!others.includes(name)) this.peers.delete(name)
    for (const name of others) {
      const path = join(syncFolder(root), name)
      const known = this.peers.get(name)
      try {
        const { mtimeMs: modified, size } = await stat(path)
        if (known?.modified === modified && known.size === size) continue
        const found = readDeviceFile(await readFile(path, 'utf8'))
        if (!found) missing = true   // the last good copy stays
        else if (found.file.format !== 1) { missing = true; newer = found.file.name }
        else this.peers.set(name, { modified, size, ...found })
      } catch {
        missing = true
      }
    }
    return { missing, newer }
  }

  private async sync() {
    const { folder } = this.library
    if (!this.on || !folder) return
    // A folder on a drive that's away must not be made again.
    if (!await stat(folder.path).then((s) => s.isDirectory(), () => false)) return this.report('Your folder can’t be found, so nothing is synced for now.')
    const { missing, newer } = await this.readPeers(folder.path)
    if (!this.on || this.library.folder !== folder) return
    const joining = this.ledger.folder !== folder.path
    const waiting = newer ? `“${newer}” uses a newer version of Weekly Papers. Update this one to sync with it.` : missing ? 'Another device’s changes are still arriving in the folder.' : undefined
    // Joining without knowing what the others have could put old values over theirs.
    if (joining && waiting) return this.report(waiting)

    // From here to the saving, nothing else runs, so no change made meanwhile can be missed.
    this.seen = this.state()
    if (joining) {
      this.ledger = { folder: folder.path, updated: 0, table: new Map() }
      this.published = undefined
    }
    const { ledger } = this
    const tables = [...this.peers.values()].map((p) => p.table)
    if (joining && tables.length) this.library.take(alignedWith(stateOf(merge(new Map(), tables), defaultSettings()), this.everything()))
    const lost = joining ? new Set<string>() : this.lost
    const now = Date.now() / 1000
    const time = joining ? (tables.length ? JOINING : STARTING) : now
    if (stamp(snapshot(this.everything(), ledger.table), ledger.table, time, this.device, lost)) ledger.updated = Math.max(ledger.updated, now)
    const merged = merge(ledger.table, tables)
    const incoming = valueChanges(ledger.table, merged)
    for (const key of merged.keys()) if (lost.has(key.slice(0, key.indexOf('|')))) incoming.add(key)
    ledger.table = merged
    if (incoming.size) {
      this.apply(merged, [...incoming])
      ledger.updated = Math.max(ledger.updated, now)
    }
    this.lost = new Set()

    // The ledger must never be ahead of the app's own files: after a crash, what they lack would look deleted.
    await this.weekly.saved()
    if (this.weekly.failedToSave) return this.report('This computer couldn’t save its own files, so nothing was shared.')
    this.files.ledger.save({ folder: ledger.folder, updated: ledger.updated, entries: Object.fromEntries(ledger.table) })
    await this.files.ledger.saved()
    await this.publish(folder.path)
    this.last = Date.now()
    this.problem = waiting
    this.onChange()
  }

  private everything = (): State => ({ collection: this.library.collection, reading: this.library.reading, ...this.weekly.state })

  private apply(table: Table, changed: string[]) {
    const { settings } = this.weekly.state
    const state = stateOf(table, settings)
    this.library.take({ ...(changed.some(isCollection) && { collection: state.collection }), ...(changed.some(isReading) && { reading: state.reading }) })
    this.weekly.take(changed.some(isTriage) ? state.triage : undefined, changed.some(isSetting) ? changedSettings(settings, state.settings) : {})
  }

  private async publish(root: string) {
    const path = join(syncFolder(root), `${this.device}.json`)
    const { updated, table } = this.ledger
    const text = JSON.stringify({ format: 1, device: this.device, name: this.name, updated, entries: Object.fromEntries([...table].sort(([a], [b]) => a < b ? -1 : 1)) } satisfies DeviceFile)
    this.published ??= await readFile(path, 'utf8').catch(() => '')
    // Also when someone else deleted it.
    if (text === this.published && await stat(path).then(() => true, () => false)) return
    await mkdir(syncFolder(root), { recursive: true })
    await replaceFile(path, Buffer.from(text))
    this.published = text
  }

  /** A device that no longer syncs: its file goes to the Trash. What it shared stays. */
  async forget(id: string) {
    const { folder } = this.library
    for (const [name, { file }] of this.peers) if (folder && file.device === id) {
      await this.trash(join(syncFolder(folder.path), name))
      this.peers.delete(name)
    }
    this.onChange()
  }
}
