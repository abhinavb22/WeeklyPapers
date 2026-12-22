// A reader window: finds or fetches its paper's PDF the way App/Views/ReaderView.swift does, then reads and writes the file.
import { app, shell, type BrowserWindow, type WebContentsView } from 'electron'
import { existsSync } from 'node:fs'
import { readdir, rm, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { labelsOf } from '../core/collection'
import { pagePrefix, type SupplementFile } from '../core/supplements'
import { articleURL, displayJournal, plainTitle, type Paper } from '../core/papers'
import { browserReason, isNamedAfter, opensInBrowser, pdfRequestURL } from '../core/pdfs'
import type { Downloads } from './downloads'
import type { Fetched } from './fetched'
import { checkPdf, PdfFile } from './files'
import type { FullIssues } from './fullIssues'
import type { Library } from './library'
import type { Publishers } from './publishers'

const WATCH_FOR = 5 * 60_000
const LOOK_EVERY = 2000

export type Stage =
  | { at: 'loading' }
  /** key changes when there's another PDF to show. */
  | { at: 'pdf'; key: number }
  | { at: 'signIn' }
  /** In the user's own browser. until: how long Downloads is watched; suggestion: a new PDF there that may be the one. */
  | { at: 'browser'; reason: string; until?: number; suggestion?: string }
  | { at: 'error'; message: string }

export interface ReaderView {
  paper?: { id: string; title: string; journal: string; type: string; collected: boolean; saved: boolean; labels: string[]; supplements: SupplementFile[] }
  /** One of the paper's supplementary PDFs is shown, not the paper. pages: what goes before its page numbers. */
  supplement?: { name: string; pages: string }
  /** Cell papers can come with their whole issue. until: Downloads is watched for it. */
  fullIssue?: { until?: number }
  /** Every label there is. */
  labels: string[]
  stage: Stage
  /** Something the user tried that didn't work. */
  problem?: string
}

export interface ReaderSources { library: Library; fetched: Fetched; downloads: Downloads; publishers: Publishers; proxyPrefix: () => string; typeLabel: (p: Paper) => string; fullIssues: FullIssues }

export class Reader {
  file?: PdfFile
  private stage: Stage = { at: 'loading' }
  private problem?: string
  private page?: WebContentsView
  private watch?: NodeJS.Timeout
  private suggested?: string
  private pdfs = 0

  constructor(readonly window: BrowserWindow, private sources: ReaderSources, private weeklyPaper?: Paper, private path?: string) {
    if (path && (!weeklyPaper || existsSync(path))) this.show(path)
    else if (path) this.stage = { at: 'error', message: `“${basename(path)}” was moved or deleted from the paper’s supplementary files.` }
    else void this.start()
    window.on('closed', () => this.leaveStage())
  }

  /** Collections may hold the same paper under another name. */
  get paper() { return this.weeklyPaper && (this.sources.library.copyOf(this.weeklyPaper) ?? this.weeklyPaper) }

  /** The name of the supplementary file shown, going by where the PDF is. */
  get supplement(): string | undefined {
    const { paper } = this, { folder } = this.sources.library
    const path = this.file?.path ?? this.path
    return paper && folder && path && dirname(path) === folder.supplementFolder(paper) ? basename(path) : undefined
  }

  view(): ReaderView {
    const { paper, stage, problem } = this
    const { library, typeLabel, fullIssues } = this.sources
    const { supplement } = this, supplements = paper ? library.supplements(paper) : []
    return {
      supplement: supplement === undefined ? undefined : { name: supplement, pages: pagePrefix(supplements, supplement) },
      paper: paper && { id: paper.id, title: plainTitle(paper), journal: displayJournal(paper), type: typeLabel(this.weeklyPaper!),
        collected: library.copyOf(paper) !== undefined, saved: library.isSaved(paper), labels: labelsOf(library.collection, paper.id), supplements },
      labels: library.collection.labels,
      fullIssue: paper?.journal === 'cell' ? { until: fullIssues.view().watching } : undefined,
      stage, problem,
    }
  }

  changed = () => { if (!this.window.isDestroyed()) this.window.webContents.send('reader', this.view()) }

  private enter(stage: Stage) {
    this.leaveStage()
    this.stage = stage
    this.problem = undefined
    this.changed()
  }

  private leaveStage() {
    clearTimeout(this.watch)
    if (!this.page) return
    if (!this.window.isDestroyed()) this.window.contentView.removeChildView(this.page)
    this.page.webContents?.close()   // gone already when the window was closed
    this.page = undefined
  }

  private show(path: string) {
    this.file = new PdfFile(path)
    this.enter({ at: 'pdf', key: ++this.pdfs })
  }

  // MARK: Finding the PDF

  async start() {
    const { library, fetched, downloads } = this.sources
    const paper = this.paper!
    this.enter({ at: 'loading' })
    const { stage } = this
    if (library.isSaved(paper)) return this.show(library.folder!.file(paper))
    if (fetched.has(paper)) return this.show(fetched.file(paper))
    if (opensInBrowser(paper) && !downloads.has(paper)) {
      return this.openInBrowser(paper.journal === 'cell' && this.sources.fullIssues.any
        ? 'This paper isn’t in a full issue you’ve downloaded. Cell only puts in papers your browser may open, so sign in on cell.com through your institution and get the issue again, or download this paper there.' : browserReason(paper))
    }
    try {
      const here = await downloads.fetch(paper)
      if (this.window.isDestroyed() || this.stage !== stage) return   // closed, or a PDF was dropped on it
      if (here) this.show(fetched.file(paper))
      else if (paper.journal === 'arxiv') this.openInBrowser(browserReason(paper))
      else this.signIn()
    } catch (e) {
      if (this.stage === stage) this.enter({ at: 'error', message: (e as Error).message })
    }
  }

  private get address() { return pdfRequestURL(this.paper!, this.sources.proxyPrefix()) }

  private signIn() {
    this.enter({ at: 'signIn' })
    const page = this.page = this.sources.publishers.signIn(this.address,
      (path) => void this.use(path).finally(() => rm(path, { force: true })),
      (reason) => {
        if (this.page === page) this.enter({ at: 'browser', reason: `This page couldn’t load inside Weekly Papers (${reason}). Open it in your regular browser instead.` })
      })
    page.setVisible(false)   // until the window says where it goes
    this.window.contentView.addChildView(page)
  }

  place(area: Electron.Rectangle) {
    this.page?.setBounds(area)
    this.page?.setVisible(true)
  }

  /** Opens the PDF's page and watches Downloads for 5 minutes. Files there are only ever copied. */
  openInBrowser(reason: string) {
    void shell.openExternal(this.address)
    const since = Date.now()
    this.enter({ at: 'browser', reason, until: since + WATCH_FOR })
    const look = async () => {
      const { stage } = this
      if (stage.at !== 'browser') return
      const files = await newPdfs(since)
      if (this.stage !== stage) return
      const match = files.find((f) => isNamedAfter(this.paper!, basename(f)))
      if (match) return this.use(match)
      this.suggested = Date.now() < stage.until! ? files[0] : undefined
      const next: Stage = { ...stage, until: Date.now() < stage.until! ? stage.until : undefined, suggestion: this.suggested && basename(this.suggested) }
      if (next.until !== stage.until || next.suggestion !== stage.suggestion) { this.stage = next; this.changed() }
      if (next.until) this.watch = setTimeout(look, LOOK_EVERY)
    }
    this.watch = setTimeout(look, LOOK_EVERY)
  }

  /** A full issue came, which may have the paper that's waited for. */
  fullIssueArrived() { if (this.stage.at === 'browser' && this.sources.downloads.has(this.paper!)) void this.start() }

  openAgain() {
    if (this.stage.at === 'browser') this.openInBrowser(this.stage.reason)
    else if (this.paper) void shell.openExternal(articleURL(this.paper))
  }

  async useSuggested() { if (this.suggested) await this.use(this.suggested) }

  /** Takes in a PDF the user downloaded. */
  async use(path: string) {
    const { fetched } = this.sources
    try {
      await fetched.add(this.paper!, path)
      if (!this.window.isDestroyed()) this.show(fetched.file(this.paper!))
    } catch (e) {
      this.problem = `Couldn’t add “${basename(path)}”: ${(e as Error).message}`
      this.changed()
    }
  }

  /** Copies the PDF into Papers/. Marks made from now on go there. */
  async save() {
    const { library } = this.sources
    await library.savePdf(this.paper!, this.file!.path)
    await this.moveTo(library.folder!.file(this.paper!))
    this.changed()
  }

  /** The PDF in Papers/ goes to the Trash. Reading goes on in a copy, kept for 30 days like any fetched PDF. */
  async unsave() {
    const { library, fetched } = this.sources
    const paper = this.paper!
    await fetched.add(paper, library.folder!.file(paper))
    await this.moveTo(fetched.file(paper))
    await library.unsave(paper)
    this.changed()
  }

  /** The same PDF, now kept elsewhere. */
  async moveTo(path: string) {
    const file = new PdfFile(path)
    await file.read()
    this.file = file
  }
}

/** PDFs that came into Downloads after a moment, newest first. */
async function newPdfs(since: number): Promise<string[]> {
  const folder = app.getPath('downloads')
  const names = (await readdir(folder).catch(() => [])).filter((n) => n.toLowerCase().endsWith('.pdf'))
  const files = await Promise.all(names.map(async (name) => {
    const path = join(folder, name)
    const time = await stat(path).then((s) => s.mtimeMs, () => 0)
    // Browsers may leave an empty file while the download runs.
    return { path, time, ready: time > since - 10_000 && await checkPdf(path).then(() => true, () => false) }
  }))
  return files.filter((f) => f.ready).sort((a, b) => b.time - a.time).map((f) => f.path)
}
