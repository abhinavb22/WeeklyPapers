// The user's folder, shared with the Mac app. Papers/ is written here, Notes/ and Citations/ by their own files. Collections/ holds the Mac's
// label folders and is left alone, and .weeklypapers/backup.plist is read, never written.
import { constants } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Collection, ReadingItem } from '../core/collection'
import { suggestedFileName, type Paper } from '../core/papers'
import type { Settings } from '../core/settings'
import type { Triage } from '../core/weekly'
import { checkPdf } from './files'
import { readPlist, type Plist } from './plist'

export interface Backup { savedAt: Date; settings: Partial<Settings>; collection: Collection; triage: Triage; reading: ReadingItem[] }

const exists = (path: string) => stat(path).then(() => true, () => false)

export class Folder {
  /** Names of the PDFs in Papers/. */
  private names = new Set<string>()
  private papers: string
  constructor(readonly path: string) { this.papers = join(path, 'Papers') }

  file = (p: Paper) => join(this.papers, suggestedFileName(p))
  supplements = (p: Paper) => this.file(p).replace(/\.pdf$/, '_Supplementary')
  isSaved = (p: Paper) => this.names.has(suggestedFileName(p))
  hasSupplements = (p: Paper) => exists(this.supplements(p))

  /** Looks at Papers/ again. Returns whether anything changed. Fails when the folder itself isn't there. */
  async look(): Promise<boolean> {
    try {
      await stat(this.path)
    } catch (e) {
      this.names = new Set()
      throw e
    }
    const names = new Set((await readdir(this.papers).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return []
      throw e
    })).filter((n) => n.toLowerCase().endsWith('.pdf')))
    const changed = names.size !== this.names.size || [...names].some((n) => !this.names.has(n))
    this.names = names
    return changed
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

const SETTINGS: (keyof Settings)[] = ['enabledJournals', 'topics', 'excludedFields', 'filteredDisplay', 'listTypes', 'pubmedEnabled', 'biorxivEnabled',
  'medrxivEnabled', 'arxivEnabled', 'pubmedJournalsOff', 'customPubmedJournals', 'people', 'peopleRange', 'peopleChosenJournalsOnly', 'peopleOpenAlex', 'typeOverrides', 'updateSchedules', 'downloadLevel', 'downloadSelection', 'widgetSelection', 'summarySource',
  'emailSubject', 'emailBody', 'titleFont', 'proxyPrefix', 'citationFormat']
