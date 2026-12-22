// Saved PDFs as ZIP files: one label, any list of papers, or everything. Ported from App/SavedExport.swift.
import { dialog, Menu, shell, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { isInside, labelParts } from '../core/collection'
import type { Paper } from '../core/papers'
import { replaceWith } from './files'
import type { Library } from './library'
import { writeZip, type ZipEntry } from './zip'

const pdfs = (n: number) => `${n} ${n === 1 ? 'PDF' : 'PDFs'}`

/** Windows allows fewer characters in names. */
const folderName = (name: string) => name.replace(/[<>:"/\\|?*]/g, '-').replace(/[. ]+$/, '').trim() || 'Weekly Papers'

/** Collections/ has a folder per label, with copies of its PDFs or links into Papers/. */
export async function everything(library: Library, root: string, links: boolean): Promise<ZipEntry[]> {
  const files = await library.folder!.everything()
  const { labels, members, papers } = library.collection
  const labelled = labels.flatMap((label) => {
    const parts = labelParts(label).map(folderName), up = '../'.repeat(parts.length + 1)
    return papers.filter((p) => members[label]?.includes(p.id) && library.isSaved(p)).map((p): ZipEntry => {
      const from = library.folder!.file(p), name = [root, 'Collections', ...parts, basename(from)].join('/')
      return links ? { name, link: `${up}Papers/${basename(from)}` } : { name, from }
    })
  })
  return once([...files.map(({ name, path }) => ({ name: `${root}/Papers/${name}`, from: path })), ...labelled])
}

/** One paper may be in the list twice, under two names. */
const once = (entries: ZipEntry[]) => [...new Map(entries.map((e) => [e.name, e])).values()]

export class ZipExport {
  onChange = () => {}
  /** One's being made. */
  busy = false
  private stopper = new AbortController()
  private running: Promise<unknown> = Promise.resolve()

  constructor(private library: Library) {}

  /** shown: the papers in the list now. name: for a ZIP of them. */
  menu(window: BrowserWindow, shown: Paper[], name: string): Menu {
    const { library } = this, { labels, papers } = library.collection
    const here = this.saved(shown).length
    return Menu.buildFromTemplate([
      { label: here ? `This List: ${pdfs(here)}…` : 'This List (no saved PDFs)', enabled: here > 0, click: () => void this.papers(window, shown, name) },
      { label: 'Everything…', enabled: library.folder?.hasPdfs ?? false, click: () => void this.everything(window) },
      ...(labels.length ? [{ type: 'separator' as const }, { label: 'One Label', enabled: false }] : []),
      ...labels.map((label): MenuItemConstructorOptions => {
        const count = this.saved(papers.filter((p) => this.has(p, label))).length
        return { label: count ? `${label}: ${pdfs(count)}…` : `${label} (no saved PDFs)`, enabled: count > 0, click: () => void this.label(window, label) }
      }),
    ])
  }

  /** With the papers of every label inside it. */
  label = (window: BrowserWindow, label: string) => this.papers(window, this.library.collection.papers.filter((p) => this.has(p, label)), labelParts(label).join(' - '))

  private has = (p: Paper, label: string) => Object.entries(this.library.collection.members).some(([l, ids]) => isInside(l, label) && ids.includes(p.id))
  private saved = (papers: Paper[]) => papers.filter(this.library.isSaved)

  private async papers(window: BrowserWindow, papers: Paper[], name: string) {
    await this.save(window, name, async () => {
      const files = this.saved(papers).map((p) => this.library.folder!.file(p)), missing = papers.length - files.length
      return {
        entries: once(files.map((from) => ({ name: `${folderName(name)}/${basename(from)}`, from }))),
        note: missing ? `${missing} ${missing === 1 ? 'paper was' : 'papers were'} left out, having no saved PDF. Save ${missing === 1 ? 'it' : 'them'} first to include ${missing === 1 ? 'it' : 'them'}.` : undefined,
      }
    })
  }

  private async everything(window: BrowserWindow) {
    let links = false
    // Windows doesn't unpack links.
    if (process.platform !== 'win32') {
      const { response } = await dialog.showMessageBox(window, {
        type: 'question', message: 'What goes in the label folders?', buttons: ['PDFs', 'Links', 'Cancel'], defaultId: 0, cancelId: 2,
        detail: 'The ZIP has a Papers folder with every PDF and a Collections folder with one folder per label.\n\nPDFs: each label folder has its own copies. Bigger, but opens anywhere.\n\nLinks: each label folder has links into Papers. Smaller, but only works on a Mac or Linux once unzipped, not on Windows or in cloud drives.',
      })
      if (response === 2) return
      links = response === 1
    }
    await this.save(window, 'Weekly Papers saved', async (root) => ({ entries: await everything(this.library, root, links) }))
  }

  /** Asks where, then makes the ZIP. what: called with the ZIP's name, for its top folder. */
  private async save(window: BrowserWindow, name: string, what: (root: string) => Promise<{ entries: ZipEntry[]; note?: string }>) {
    if (this.busy) return
    const { filePath } = await dialog.showSaveDialog(window, { defaultPath: `${folderName(name)}.zip`, filters: [{ name: 'ZIP', extensions: ['zip'] }] })
    if (!filePath || this.busy) return
    const { signal } = this.stopper
    const progress = (part: number) => { if (!window.isDestroyed()) window.setProgressBar(part) }
    const tell = async (options: Electron.MessageBoxOptions) => { if (!signal.aborted) await (window.isDestroyed() ? dialog.showMessageBox(options) : dialog.showMessageBox(window, options)) }
    this.busy = true
    this.onChange()
    const making = (async () => {
      await this.library.folder!.look()   // files may have come or gone
      const { entries, note } = await what(folderName(basename(filePath).replace(/\.zip$/i, '')))
      if (!entries.length) throw new Error('None of these papers has a saved PDF. Save them first, then export.')
      const sizes = await Promise.all(entries.map(async (e) => 'from' in e ? (await stat(e.from)).size : 0))
      const total = sizes.reduce((sum, size) => sum + size, 1)
      await replaceWith(filePath, (path) => writeZip(path, entries, { signal, onProgress: (bytes) => progress(bytes / total) }))
      return note
    })()
    this.running = making.catch(() => {})
    try {
      const note = await making
      progress(-1)
      shell.showItemInFolder(filePath)
      if (note) await tell({ type: 'info', message: 'The ZIP was saved', detail: note })
    } catch (e) {
      progress(-1)
      await tell({ type: 'error', message: 'Couldn’t make the ZIP', detail: (e as Error).message })
    } finally {
      this.busy = false
      this.onChange()
    }
  }

  /** The app is quitting. Leaves no half-made file. */
  async stop() {
    this.stopper.abort()
    await this.running
  }
}
