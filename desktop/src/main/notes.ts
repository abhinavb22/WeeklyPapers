// The Notes folder: Markdown files shared with the Mac app and Obsidian, and their pictures in Notes/attachments/.
import { copyFile, mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { noteEntry, noteFileName, noteNameFor, noteSummary, noteTemplate, paperReference, plainText, retitled, shortCitation, standaloneNote, type NoteEntry } from '../core/notes'
import { plainTitle, pmidOf, type Paper } from '../core/papers'
import { replaceFile } from './files'
import type { Library } from './library'

const PICTURES = /\.(png|jpe?g|gif|webp|bmp|svg|tiff?|heic)$/i

/** What a paper's reader needs to show its note. */
export interface PaperNote { file: string; template: string; citation: string; reference: string }
/** To be made into pages. paper: the id of the one it's about. */
export interface PrintedNote { file: string; text: string; paper?: string }
export interface PaperChoice { id: string; title: string; detail: string; reference: string }
/** known: the text the editor last read or saved, undefined for a new note. */
export type NoteSaved = { ok: true } | { ok: false; error: string; theirs?: string }

const exists = (path: string) => stat(path).then(() => true, () => false)

export class Notes {
  onChange = () => {}
  /** A note's text was saved by the editor with this id. */
  onSaved: (file: string, text: string, editor: string) => void = () => {}
  onRenamed: (from: string, to: string) => void = () => {}
  private writing: Promise<unknown> = Promise.resolve()
  /** What each open editor last saved: it may save again before it hears back. */
  private last = new Map<string, string>()
  private summaries = new Map<string, string>()

  constructor(private library: Library, private known: () => Paper[], private trash: (path: string) => Promise<void>) {}

  get folder() { return this.library.folder && join(this.library.folder.path, 'Notes') }

  /** Only files directly in Notes/. */
  path(file: string): string {
    if (!this.folder) throw new Error('no folder is chosen yet')
    if (basename(file) !== file || !/\.md$/i.test(file)) throw new Error('that isn’t a note')
    return join(this.folder, file)
  }

  saved = () => this.writing

  // MARK: Reading

  private async files(): Promise<string[]> {
    return (this.folder ? await readdir(this.folder).catch(() => []) : []).filter((f) => /\.md$/i.test(f) && !f.startsWith('.'))
  }

  /** Newest edit first. */
  async list(): Promise<NoteEntry[]> {
    const papers = new Map(this.known().reverse().map((p) => [noteFileName(p).normalize(), p]))
    const entries = await Promise.all((await this.files()).map(async (file) => {
      const [text, { mtimeMs }] = await Promise.all([readFile(this.path(file), 'utf8'), stat(this.path(file))]).catch(() => ['', { mtimeMs: 0 }] as const)
      const paper = papers.get(file.normalize())
      return noteEntry(file, mtimeMs, text.replaceAll('\r\n', '\n'), paper && { ...paper, title: plainTitle(paper) })
    }))
    this.keepSummaries(new Map(entries.flatMap((e) => e.summarised ? [[e.file, e.snippet!]] : [])))
    return entries.sort((a, b) => b.modified - a.modified)
  }

  private keepSummaries(summaries: Map<string, string>) {
    const same = summaries.size === this.summaries.size && [...summaries].every(([file, s]) => this.summaries.get(file) === s)
    this.summaries = summaries
    if (!same) this.library.onChange()
  }

  summary = (p: Paper) => this.summaries.get(noteFileName(p))

  /** Undefined when there's no such note yet. */
  async read(file: string): Promise<string | undefined> {
    const bytes = await readFile(this.path(file)).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'ENOENT') throw e })
    if (!bytes) return undefined
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes).replaceAll('\r\n', '\n')
    } catch {
      throw new Error('this note isn’t plain text the app can read, so it’s left alone')
    }
  }

  forPaper(p: Paper): PaperNote {
    const pmid = pmidOf(p) ?? pmidOf(this.library.copyOf(p) ?? p)
    return { file: noteFileName(p), template: noteTemplate({ ...p, pmid }), citation: shortCitation(p), reference: paperReference(p) }
  }

  choices = (): PaperChoice[] => this.library.collection.papers.map((p) => ({ id: p.id, title: plainTitle(p), detail: shortCitation(p), reference: paperReference(p) }))

  // MARK: Writing

  private queue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.writing.then(task)
    this.writing = result.catch(() => {})
    return result
  }

  /** Refuses when the file no longer holds what the editor started from. leaving: nobody can answer, so both versions are kept. */
  write(file: string, text: string, known: string | undefined, editor: string, leaving = false): Promise<NoteSaved> {
    return this.queue(async () => {
      try {
        const path = this.path(file)
        const now = await this.read(file)
        if (now !== undefined && now !== known && now !== text && now !== this.last.get(`${editor} ${file}`)) {
          if (!leaving) return { ok: false, error: 'This note was changed somewhere else while you were typing.', theirs: now }
          await writeFile(join(this.folder!, `${await this.free(`${file.slice(0, -3)} (my version)`)}.md`), text)
          this.onChange()
          return { ok: true }
        }
        await mkdir(this.folder!, { recursive: true })
        const windows = now !== undefined && (await readFile(path, 'utf8')).includes('\r\n')
        await replaceFile(path, Buffer.from(windows ? text.replaceAll('\n', '\r\n') : text))
        if (leaving) this.last.delete(`${editor} ${file}`)
        else this.last.set(`${editor} ${file}`, text)
        const written = noteSummary(text)
        const summary = written && plainText(written)
        if (summary !== this.summaries.get(file)) {
          if (summary) this.summaries.set(file, summary)
          else this.summaries.delete(file)
          this.library.onChange()
        }
        this.onSaved(file, text, editor)
        this.onChange()
        return { ok: true }
      } catch (e) {
        return { ok: false, error: `Couldn’t save the note: ${(e as Error).message}` }
      }
    })
  }

  /** The name, numbered when a note has it. Upper and lower case count as the same, as on Macs and Windows. */
  private async free(name: string, except?: string): Promise<string> {
    const taken = new Set((await this.files()).filter((f) => f !== except).map((f) => f.toLowerCase()))
    let candidate = name
    for (let n = 2; taken.has(`${candidate}.md`.toLowerCase()); n++) candidate = `${name} ${n}`
    return candidate
  }

  create = (title: string) => this.queue(async () => {
    const file = `${await this.free(noteNameFor(title))}.md`
    await mkdir(this.folder!, { recursive: true })
    const now = new Date()
    const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
    await writeFile(this.path(file), standaloneNote(title, today), { flag: 'wx' })
    this.onChange()
    return file
  })

  rename = (file: string, title: string) => this.queue(async () => {
    const text = await this.read(file)
    if (text === undefined) throw new Error('the note isn’t there any more')
    const to = `${await this.free(noteNameFor(title), file)}.md`
    await replaceFile(this.path(file), Buffer.from(retitled(text, title, file.slice(0, -3))))
    if (to !== file) await rename(this.path(file), this.path(to))
    this.onRenamed(file, to)
    this.onChange()
    return to
  })

  remove = (file: string) => this.queue(async () => {
    await this.trash(this.path(file))
    this.onChange()
  })

  // MARK: Pictures

  /** Copies a picture in, or saves a pasted one. Returns its name. */
  addPicture = (source: string | Uint8Array) => this.queue(async () => {
    if (!this.folder) throw new Error('no folder is chosen yet')
    const folder = join(this.folder, 'attachments')
    const name = typeof source === 'string' ? basename(source) : `Pasted image ${stamp(new Date())}.png`
    if (!PICTURES.test(name)) throw new Error(`“${name}” isn’t a picture`)
    await mkdir(folder, { recursive: true })
    let free = name
    for (let n = 2; await exists(join(folder, free)); n++) free = `${name.slice(0, -extname(name).length)} ${n}${extname(name)}`
    if (typeof source === 'string') await copyFile(source, join(folder, free))
    else await writeFile(join(folder, free), source)
    return free
  })

  /** Looked for next to the note, in attachments, and from the folder above. Never outside the user's folder. */
  async picture(target: string): Promise<string | undefined> {
    if (!this.folder || !PICTURES.test(target)) return undefined
    const top = this.library.folder!.path
    const tries = [resolve(this.folder, target), join(this.folder, 'attachments', basename(target)), join(this.folder, basename(target)), resolve(top, target)]
    for (const path of tries) {
      const inside = relative(top, path)
      if (!inside.startsWith('..') && !isAbsolute(inside) && await exists(path)) return path
    }
    return undefined
  }
}

/** Obsidian's naming: 20241129153012. */
function stamp(d: Date): string {
  return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join('')
}
