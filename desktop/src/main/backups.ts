// Keeps the backup in the user's folder up to date: .weeklypapers/backups/<device>/latest.json, and one dated copy for each of the last
// days that had changes. Each computer has its own, so two that share the folder never write the same file.
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { backupOf, outdated, papersIn, readBackup, stamped, stateFrom, type BackupFile } from '../core/backup'
import { changedSettings, type State } from '../core/sync'
import { replaceFile } from './files'
import type { Library } from './library'
import type { Weekly } from './weekly'

const SETTLE = 5000
const LATEST = 'latest.json'
const DATED = /^\d{4}-\d{2}-\d{2} \d{6}\.json$/

/** id: which file. here: made on this computer. */
export interface BackupItem { id: string; name: string; here: boolean; savedAt: number; papers: number }
/** last: ms. */
export interface BackupsView { last?: number; problem?: string }

const backupsFolder = (root: string) => join(root, '.weeklypapers', 'backups')

export class Backups {
  onChange = () => {}
  private last?: number
  private problem?: string
  /** Keeps what's there as a dated copy at the next change, whatever the day. */
  private keepNext = false
  /** Kinds of key whose file wasn't there, or was unreadable, at launch. It may just never have been made. */
  private missing: Set<string>
  private seen: unknown[] = []
  private timer?: NodeJS.Timeout
  private working: Promise<unknown> = Promise.resolve()

  constructor(private library: Library, private weekly: Weekly, private device: string, private name: string) {
    const { collection, reading } = library.found, { triage, settings } = weekly.found
    this.missing = new Set([...(collection ? [] : ['c', 'x', 'l', 'm']), ...(reading ? [] : ['r']), ...(triage ? [] : ['tl', 'td', 'tr']), ...(settings ? [] : ['s'])])
  }

  view = (): BackupsView => ({ last: this.last, problem: this.problem })

  /** Whether the app lost something the backup has. */
  private lost = ({ entries }: BackupFile) => Object.keys(entries).some((k) => this.missing.has(k.slice(0, k.indexOf('|'))))

  /** At launch, before anything is saved: if the app lost something, the backup that has it, kept as a dated copy. */
  rescue(): Promise<BackupItem | undefined> {
    return this.queue(async () => {
      const { folder } = this.library
      if (!folder || !this.missing.size) return undefined
      const own = join(backupsFolder(folder.path), this.device)
      const text = await readFile(join(own, LATEST), 'utf8').catch(() => ''), file = readBackup(text)
      if (!file || !this.lost(file)) return undefined
      this.missing.clear()
      const name = `${stamped(file.savedAt)}.json`
      await replaceFile(join(own, name), Buffer.from(text))
      return { id: `${this.device}/${name}`, name: file.name, here: true, savedAt: file.savedAt, papers: papersIn(file) }
    })
  }

  private everything = (): State => ({ collection: this.library.collection, reading: this.library.reading, ...this.weekly.state })

  /** Something may have changed. */
  changed() {
    const { triage, settings } = this.weekly.state
    const now = [this.library.folder, this.library.collection, this.library.reading, triage, settings]
    if (now.every((s, i) => s === this.seen[i])) return
    // What another install of the app left in a folder just chosen stays.
    if (this.seen[0] !== undefined && this.seen[0] !== now[0]) this.keepNext = true
    this.seen = now
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.save(), SETTLE)
  }

  /** Saves now, if anything changed. */
  save(): Promise<void> {
    clearTimeout(this.timer)
    this.timer = undefined
    return this.queue(() => this.write()).then(() => this.report(), (e: Error) => this.report(`Couldn’t save the backup: ${e.message}`))
  }

  async finish() {
    if (this.timer) await this.save()
    await this.working
  }

  private queue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.working.then(task)
    this.working = result.catch(() => {})
    return result
  }

  private report(problem?: string) {
    this.problem = problem
    this.onChange()
  }

  private async write() {
    const { folder } = this.library
    // A folder on a drive that's away must not be made again.
    if (!folder || !await stat(folder.path).then((s) => s.isDirectory(), () => false)) return
    const own = join(backupsFolder(folder.path), this.device), path = join(own, LATEST)
    const text = await readFile(path, 'utf8').catch((e: NodeJS.ErrnoException) => { if (e.code !== 'ENOENT') throw e })
    const before = text === undefined ? undefined : readBackup(text)
    const now = backupOf(this.everything())
    if (before && JSON.stringify([before.entries, before.own]) === JSON.stringify([now.entries, now.own])) { this.last = before.savedAt; return }

    await mkdir(own, { recursive: true })
    const savedAt = Date.now()
    if (text !== undefined && before && (this.keepNext || this.lost(before) || stamped(before.savedAt).slice(0, 10) !== stamped(savedAt).slice(0, 10) || (papersIn(before) > 0 && papersIn(now) === 0))) {
      await replaceFile(join(own, `${stamped(before.savedAt)}.json`), Buffer.from(text))
    }
    await replaceFile(path, Buffer.from(JSON.stringify({ format: 1, name: this.name, savedAt, ...now } satisfies BackupFile)))
    this.keepNext = false
    this.missing.clear()
    this.last = savedAt
    const dated = (await readdir(own)).filter((n) => DATED.test(n))
    for (const name of outdated(dated)) await rm(join(own, name), { force: true })
  }

  // MARK: Restoring

  private async files(root: string): Promise<{ item: BackupItem; file: BackupFile }[]> {
    const top = backupsFolder(root)
    const devices = (await readdir(top, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).map((e) => e.name)
    const found = await Promise.all(devices.map(async (device) => {
      const names = (await readdir(join(top, device)).catch(() => [])).filter((n) => n === LATEST || DATED.test(n))
      return Promise.all(names.map(async (name) => {
        const file = await readFile(join(top, device, name), 'utf8').then(readBackup, () => undefined)
        return file ? [{ file, item: { id: `${device}/${name}`, name: file.name, here: device === this.device, savedAt: file.savedAt, papers: papersIn(file) } }] : []
      }))
    }))
    return found.flat(2).sort((a, b) => b.item.savedAt - a.item.savedAt)
  }

  /** Every one in the folder, newest first, other computers' too. */
  list = async (): Promise<BackupItem[]> => this.library.folder ? (await this.files(this.library.folder.path)).map((f) => f.item) : []

  /** What a folder's newest backup holds. */
  async newestIn(root: string): Promise<{ item: BackupItem; state: State } | undefined> {
    const [newest] = await this.files(root)
    return newest && { item: newest.item, state: stateFrom(newest.file, Date.now()) }
  }

  /** Puts everything back as it was. What's here now is kept as a dated copy first. */
  async restore(id: string) {
    const { folder } = this.library
    const found = folder && (await this.files(folder.path)).find((f) => f.item.id === id)
    if (!found) throw new Error('that backup isn’t there any more')
    await this.queue(() => this.write())
    this.keepNext = true
    const { collection, reading, triage, settings } = stateFrom(found.file, Date.now())
    this.library.take({ collection, reading })
    const now = this.weekly.state.settings
    const { defaultCitationStyle, widgetJournals, rotationMinutes } = settings
    this.weekly.take(triage, { ...changedSettings(now, settings), defaultCitationStyle, widgetJournals, rotationMinutes })
    await this.save()
    if (this.problem) throw new Error(this.problem)
  }
}
