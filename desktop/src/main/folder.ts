// The user's folder, shared with the Mac app. Papers/ is written here, Notes/ and Citations/ by their own files. Collections/ holds the Mac's
// label folders and is left alone, and .weeklypapers/backup.plist is read, never written.
import { constants } from 'node:fs'
import { copyFile, cp, mkdir, readdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import type { Collection, ReadingItem } from '../core/collection'
import { suggestedFileName, type Paper } from '../core/papers'
import type { Settings } from '../core/settings'
import { byName, freeName, isPdfName, type SupplementFile } from '../core/supplements'
import type { Triage } from '../core/weekly'
import { checkPdf } from './files'
import { readPlist, type Plist } from './plist'

export interface Backup { savedAt: Date; settings: Partial<Settings>; collection: Collection; triage: Triage; reading: ReadingItem[] }

const SUPPLEMENTS = '_Supplementary'
/** Files systems leave in folders. Nobody put them there. */
const isHidden = (name: string) => name.startsWith('.') || /^(desktop\.ini|thumbs\.db)$/i.test(name)

const exists = (path: string) => stat(path).then(() => true, () => false)

export class Folder {
  /** Names of the PDFs in Papers/. */
  private names = new Set<string>()
  /** By the name of the supplementary folder. */
  private supplementary = new Map<string, SupplementFile[]>()
  private papers: string
  constructor(readonly path: string) { this.papers = join(path, 'Papers') }

  file = (p: Paper) => join(this.papers, suggestedFileName(p))
  supplementFolder = (p: Paper) => this.file(p).replace(/\.pdf$/, SUPPLEMENTS)
  supplements = (p: Paper): SupplementFile[] => this.supplementary.get(basename(this.supplementFolder(p))) ?? NONE
  isSaved = (p: Paper) => this.names.has(suggestedFileName(p))
  get hasPdfs() { return this.names.size > 0 }
  hasSupplements = (p: Paper) => exists(this.supplementFolder(p))

  /** Looks at Papers/ again. Returns whether anything changed. Fails when the folder itself isn't there. */
  async look(): Promise<boolean> {
    try {
      await stat(this.path)
    } catch (e) {
      this.names = new Set()
      this.supplementary = new Map()
      throw e
    }
    const all = await readdir(this.papers, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return []
      throw e
    })
    const names = new Set(all.map((e) => e.name).filter(isPdfName))
    const supplementary = new Map((await Promise.all(all.filter((e) => e.isDirectory() && e.name.endsWith(SUPPLEMENTS))
      .map(async ({ name }) => [name, await filesIn(join(this.papers, name))] as const))).filter(([, files]) => files.length))
    const changed = names.size !== this.names.size || [...names].some((n) => !this.names.has(n)) || JSON.stringify([...supplementary]) !== JSON.stringify([...this.supplementary])
    this.names = names
    this.supplementary = supplementary
    return changed
  }

  /** Every PDF, and what's in the supplementary folders. name: from Papers/, with / between folders. */
  async everything(): Promise<{ name: string; path: string }[]> {
    const inside = await Promise.all([...this.supplementary.keys()].map(async (folder) => {
      const entries = await readdir(join(this.papers, folder), { recursive: true, withFileTypes: true })
      const files = await Promise.all(entries.map(async (e) => {
        const path = join(e.parentPath, e.name), name = relative(this.papers, path).split(sep)
        return !name.some(isHidden) && (await stat(path).catch(() => undefined))?.isFile() ? [{ name: name.join('/'), path }] : []
      }))
      return files.flat()
    }))
    return [...[...this.names].map((name) => ({ name, path: join(this.papers, name) })), ...inside.flat()]
  }

  // MARK: Supplementary files

  /** Only one that's there, so a name can't lead anywhere else. */
  supplement(p: Paper, name: string): string {
    if (!this.supplements(p).some((f) => f.name === name)) throw new Error(`“${name}” isn’t among the paper’s supplementary files any more`)
    return join(this.supplementFolder(p), name)
  }

  /** Whether a file is one of the paper's already. */
  isOwn = (p: Paper, path: string) => [this.file(p), this.supplementFolder(p)].some((own) => resolve(path) === resolve(own) || resolve(dirname(path)) === resolve(own))

  /** Copies files and folders in. Never replaces one. */
  async addSupplements(p: Paper, paths: string[]) {
    const to = this.supplementFolder(p)
    try {
      for (const path of paths.filter((from) => !this.isOwn(p, from))) {
        if (!relative(resolve(path), resolve(to)).startsWith('..')) throw new Error(`“${basename(path)}” holds your Papers folder`)
        await mkdir(to, { recursive: true })
        await cp(path, join(to, freeName(basename(path), await readdir(to))), { recursive: true, force: false, errorOnExist: true })
      }
    } finally {
      await this.look()
    }
  }

  /** The main PDF, if there is one, becomes a supplementary file. Returns where it went. */
  async demote(p: Paper): Promise<string | undefined> {
    if (!this.isSaved(p)) return undefined
    const folder = this.supplementFolder(p)
    await mkdir(folder, { recursive: true })
    const to = join(folder, freeName(basename(this.file(p)), await readdir(folder)))
    await rename(this.file(p), to)
    await this.look()
    return to
  }

  /** A supplementary PDF becomes the main one. There must be none. */
  async promote(p: Paper, name: string) {
    if (!isPdfName(name)) throw new Error('only a PDF can be the main text')
    const from = this.supplement(p, name)
    await checkPdf(from)
    if (await exists(this.file(p))) throw new Error('the paper has a main PDF already')
    await rename(from, this.file(p))
    await this.tidySupplements(p)
  }

  /** Takes the folder away when nothing's left in it. */
  async tidySupplements(p: Paper) {
    const folder = this.supplementFolder(p)
    const left = await readdir(folder).catch(() => ['?'])
    if (left.every(isHidden)) {
      for (const name of left) await rm(join(folder, name), { force: true })
      await rmdir(folder)
    }
    await this.look()
  }

  /** Folders from old versions of the Mac app are arranged differently, and that app converts them. */
  needsMacApp = async () => await exists(join(this.path, 'saved')) || await exists(join(this.path, 'files'))

  async prepare() {
    await mkdir(this.papers, { recursive: true })
    // Tells the Mac app that Papers/ holds PDFs, not label folders as it once did.
    const own = join(this.path, '.weeklypapers')
    await mkdir(own, { recursive: true })
    await writeFile(join(own, 'layout'), '3', { flag: 'wx' }).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'EEXIST') throw e })
    await this.look()
  }

  /** Copies a PDF in under the paper's name. Never replaces one. */
  async save(p: Paper, source: string) {
    await checkPdf(source)
    await mkdir(this.papers, { recursive: true })
    await copyFile(source, this.file(p), constants.COPYFILE_EXCL)
    await this.look()
  }

  /** What the Mac app last backed up here, if anything. */
  async backup(): Promise<Backup | undefined> {
    const bytes = await readFile(join(this.path, '.weeklypapers', 'backup.plist')).catch(() => undefined)
    if (!bytes) return undefined
    const { savedAt, files = {}, defaults = {} } = readPlist(bytes) as { savedAt: Date; files?: Record<string, Buffer>; defaults?: Record<string, Plist> }
    const json = <T>(name: string, otherwise: T): T => files[name] ? JSON.parse(files[name].toString('utf8')) : otherwise
    const settings = Object.fromEntries(SETTINGS.filter((k) => defaults[k] !== undefined).map((k) => {
      const value = defaults[k]
      return [k, Buffer.isBuffer(value) ? JSON.parse(value.toString('utf8')) : value]
    }))
    const collection = json<Partial<Collection>>('collection.json', {})
    return {
      savedAt, settings,
      // Papers waiting for deletion on the Mac are the Mac's to delete: it may have brought them back since.
      collection: { papers: [], labels: [], members: {}, added: {}, ...collection, removing: {} },
      triage: { later: [], dismissed: [], restored: [], ...json<Partial<Triage>>('triage.json', {}) },
      reading: json('reading-list.json', []),
    }
  }
}

const NONE: SupplementFile[] = []

async function filesIn(folder: string): Promise<SupplementFile[]> {
  const entries = (await readdir(folder, { withFileTypes: true }).catch(() => [])).filter((e) => !isHidden(e.name))
  return byName(await Promise.all(entries.map(async (e) => {
    const about = await stat(join(folder, e.name)).catch(() => undefined)
    return about?.isDirectory() ? { name: e.name, folder: true } : { name: e.name, folder: false, size: about?.size }
  })))
}

const SETTINGS: (keyof Settings)[] = ['enabledJournals', 'topics', 'excludedFields', 'filteredDisplay', 'listTypes', 'pubmedEnabled', 'biorxivEnabled',
  'medrxivEnabled', 'arxivEnabled', 'pubmedJournalsOff', 'customPubmedJournals', 'people', 'peopleRange', 'peopleChosenJournalsOnly', 'peopleOpenAlex', 'typeOverrides', 'updateSchedules', 'downloadLevel', 'downloadSelection', 'widgetSelection', 'summarySource',
  'emailSubject', 'emailBody', 'titleFont', 'proxyPrefix', 'citationFormat']
