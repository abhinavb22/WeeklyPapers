// Keeps Citations/citations.json in the user's folder in step with Collections. The Mac app writes the same file.
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { byFamily, fetchCitation, isStale, localCitation, merged, readCitation, swiftJson, type Citation } from '../core/citations'
import { doiOf, type Paper } from '../core/papers'
import { replaceFile } from './files'
import type { Folder } from './folder'
import type { Library } from './library'

/** A record as it stands in the file, with anything this app doesn't know about. */
type Stored = Record<string, unknown> & { id: string }
const SAVE_EVERY = 20

export class Citations {
  /** By paper id. Undefined: to be taken out of the file. */
  private changes = new Map<string, Stored | undefined>()
  private records = new Map<string, Stored>()
  private readFrom?: Folder
  private known?: Set<string>
  private timer?: NodeJS.Timeout
  private working: Promise<void> = Promise.resolve()
  private writing: Promise<void> = Promise.resolve()
  private closing = false

  constructor(private library: Library) {}

  /** Collections or the folder may have changed. Looks up new papers a couple of seconds later. */
  changed() {
    const { papers } = this.library.collection
    // Only papers taken out here are dropped: the Mac's Collections may hold papers this app doesn't have.
    const now = new Set(papers.map((p) => p.id))
    for (const id of this.known ?? []) if (!now.has(id)) this.changes.set(id, undefined)
    for (const id of now) if (this.changes.has(id) && !this.changes.get(id)) this.changes.delete(id)   // brought back
    this.known = now
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.working = this.working.then(() => this.sync()).catch((e) => console.error('Couldn’t update the citations:', e))
    }, 2000)
  }

  /** What's still to be written, when quitting. */
  async saved() {
    this.closing = true
    clearTimeout(this.timer)
    await this.write().catch((e) => console.error('Couldn’t save the citations:', e))
  }

  /** In the order given, looking up any that aren't stored. Without a connection, from what the app knows. */
  async of(papers: Paper[]): Promise<Citation[]> {
    await this.read().catch(() => {})
    const found: Citation[] = []
    for (const p of papers) {
      const paper = this.library.copyOf(p) ?? p
      const stored = await this.lookUp(paper).catch(() => undefined)
      found.push(stored ? merged(readCitation(stored), paper) : localCitation(paper))
    }
    void this.write().catch((e) => console.error('Couldn’t save the citations:', e))
    return found
  }

  private async sync() {
    if (!this.library.folder || this.library.missing) return
    await this.read()
    let fresh = 0
    for (const p of this.library.collection.papers) {
      if (this.closing) return
      if (!isStale(this.stored(p.id), Date.now())) continue
      try {
        await this.lookUp(p)
      } catch {
        break   // no connection; the next change or launch goes on
      }
      if (++fresh % SAVE_EVERY === 0) await this.write()
    }
    await this.write()
  }

  private stored(id: string): Citation | undefined {
    const raw = this.changes.get(id) ?? this.records.get(id)
    return raw && readCitation(raw)
  }

  private async lookUp(p: Paper): Promise<Stored> {
    const old = this.changes.get(p.id) ?? this.records.get(p.id)
    if (old && !isStale(readCitation(old), Date.now())) return old
    const citation = (doiOf(p) ? await fetchCitation(p) : undefined) ?? localCitation(p)
    const record = { ...citation, checked: new Date().toISOString().replace(/\.\d+Z$/, 'Z') }
    if (this.library.copyOf(p)) this.changes.set(p.id, record)
    else this.records.set(p.id, record)   // for this session
    return record
  }

  private file = (folder: Folder) => join(folder.path, 'Citations', 'citations.json')

  /** The records in the file, as they are now. Fails on a file it can't make sense of, so that's never replaced. */
  private async read() {
    const { folder } = this.library
    if (this.readFrom !== folder) {
      this.changes.clear()
      this.records.clear()
      this.readFrom = folder
    }
    if (!folder) return
    const text = await readFile(this.file(folder), 'utf8').catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return '[]'; throw e })
    const list: Stored[] = JSON.parse(text)
    if (!Array.isArray(list)) throw new Error('citations.json isn’t a list')
    for (const r of list) this.records.set(String(r.id), r)
    const inFile = new Set(list.map((r) => String(r.id)))
    for (const p of this.library.collection.papers) if (!inFile.has(p.id)) this.records.delete(p.id)
  }

  /** Puts the changes into the file as it is now, one write at a time. */
  private write(): Promise<void> {
    const done = this.writing.then(async () => {
      const { folder } = this.library
      if (!folder || this.library.missing || !this.changes.size) return
      if (this.readFrom !== folder) return
      const path = this.file(folder)
      const text = await readFile(path, 'utf8').catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return '[]'; throw e })
      const records = new Map((JSON.parse(text) as Stored[]).map((r) => [String(r.id), r]))
      const changes = new Map(this.changes)
      for (const [id, record] of changes) {
        if (record) records.set(id, record)
        else records.delete(id)
      }
      const list = [...records.values()].map((raw) => ({ raw, read: readCitation(raw) })).sort((a, b) => byFamily(a.read, b.read)).map((r) => r.raw)
      // Not recursive: a folder that has gone away isn't made again.
      await mkdir(dirname(path)).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'EEXIST') throw e })
      const written = swiftJson(list)
      if (written !== text) await replaceFile(path, Buffer.from(written))
      for (const [id, record] of changes) {
        if (record) this.records.set(id, record)
        else this.records.delete(id)
        if (this.changes.get(id) === record) this.changes.delete(id)
      }
    })
    this.writing = done.catch(() => {})
    return done
  }
}
