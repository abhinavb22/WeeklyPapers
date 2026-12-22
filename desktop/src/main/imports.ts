// The Imports page: what was searched for, and the PDFs being imported. Ported from App/Imports.swift, App/PDFImport.swift and App/ManualAdd.swift.
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { identify, searchArXivFields, searchPreprintFields, searchPubMedFields, type ImportSource } from '../core/importSearch'
import { draftProblem, manualPaper, readingOf, type ImportFields, type ManualDraft } from '../core/imports'
import type { JournalID } from '../core/journals'
import { displayJournal, plainTitle, pmidOf, type Paper } from '../core/papers'
import type { PdfAbout } from '../pdf/types'
import type { Fetched } from './fetched'
import { checkPdf } from './files'
import type { Library } from './library'

/** A paper as the Imports page shows it. */
export interface ImportRow {
  id: string
  journal: JournalID
  journalName: string
  title: string
  authors: string[]
  date: string
  pmid?: string
  openAccess: boolean
  /** The one already in Collections. title: only when that's another copy of it. */
  copy?: { saved: boolean; title?: string }
}
export interface PdfRow { id: string; name: string; paper?: ImportRow; reason?: string; /** Can still be added by hand. */ kept: boolean }
export interface ImportsView {
  searching: boolean
  searched: boolean
  error?: string
  results: Record<ImportSource, ImportRow[]>
  /** Newest first. */
  pdfs: PdfRow[]
}
export interface StagedPdf { id: string; name: string }

interface PdfItem { id: string; name: string; paper?: Paper; reason?: string; /** Its copy was put with the fetched PDFs, where the reader finds it. */ placed?: boolean }

const NOTHING: Record<ImportSource, Paper[]> = { pubmed: [], preprints: [], arxiv: [] }
const NAMES: Record<ImportSource, string> = { pubmed: 'PubMed', preprints: 'bioRxiv and medRxiv', arxiv: 'arXiv' }

export class Imports {
  onChange = () => {}
  /** A PDF was saved from one place to another. */
  onMoved: (from: string, to: string) => Promise<void> = async () => {}
  private results = NOTHING
  private searching = false
  private searched = false
  private error?: string
  /** Goes up with each search, so a slower earlier one is dropped. */
  private searches = 0
  private items: PdfItem[] = []
  private staged = new Map<string, StagedPdf>()
  private ready: Promise<unknown>

  /** folder: for copies of the PDFs, only while they're being imported. */
  constructor(private folder: string, private library: Library, private fetched: Fetched) {
    this.ready = rm(folder, { recursive: true, force: true }).then(() => mkdir(folder, { recursive: true }))
    this.ready.catch(() => {})   // reported when a PDF is copied there
  }

  view(): ImportsView {
    const { results: { pubmed, preprints, arxiv } } = this
    return {
      searching: this.searching, searched: this.searched, error: this.error,
      results: { pubmed: pubmed.map(this.row), preprints: preprints.map(this.row), arxiv: arxiv.map(this.row) },
      pdfs: this.items.map(({ id, name, paper, reason }) => ({ id, name, paper: paper && this.row(paper), reason, kept: this.staged.has(id) })),
    }
  }

  private row = (p: Paper): ImportRow => {
    const copy = this.library.copyOf(p)
    return {
      id: p.id, journal: p.journal, journalName: displayJournal(p), title: plainTitle(p), authors: p.authors, date: p.date, pmid: pmidOf(p), openAccess: p.isOpenAccess,
      copy: copy && { saved: this.library.isSaved(copy), title: copy.id === p.id ? undefined : plainTitle(copy) },
    }
  }

  papers = (): Paper[] => [...Object.values(this.results).flat(), ...this.items.flatMap((i) => i.paper ?? [])]

  // MARK: Searching

  async search(fields: ImportFields) {
    const search = ++this.searches
    Object.assign(this, { searching: true, error: undefined })
    this.onChange()
    const problems: string[] = []
    const ask = (source: ImportSource, answer: Promise<Paper[]>) => answer.catch((e: Error) => { problems.push(`${NAMES[source]}: ${e.message}.`); return [] })
    const preprints = !/\d/.test(fields.pmid)   // they have no PMIDs
    const [pubmed, bio, arxiv] = await Promise.all([
      ask('pubmed', searchPubMedFields(fields)),
      preprints ? ask('preprints', searchPreprintFields(fields)) : [],
      preprints ? ask('arxiv', searchArXivFields(fields)) : [],
    ])
    if (search !== this.searches) return
    this.results = { pubmed, preprints: bio, arxiv }
    Object.assign(this, { searching: false, searched: true, error: problems.length ? `Some searches failed. ${problems.join(' ')} Try again in a moment.` : undefined })
    this.onChange()
  }

  clearSearch() {
    this.searches++
    this.results = NOTHING
    Object.assign(this, { searching: false, searched: false, error: undefined })
    this.onChange()
  }

  // MARK: PDFs

  private path = (id: string) => join(this.folder, `${id}.pdf`)

  /** Takes a copy, so the PDF can be moved or changed meanwhile. */
  async stage(path: string): Promise<StagedPdf> {
    await this.ready
    await checkPdf(path)
    const pdf = { id: randomUUID(), name: basename(path) }
    await copyFile(path, this.path(pdf.id))
    this.staged.set(pdf.id, pdf)
    return pdf
  }

  async unstage(id: string) {
    if (this.staged.delete(id)) await rm(this.path(id), { force: true })
  }

  /** Lists PDFs for importing. Returns the ones to read. */
  async list(paths: string[]): Promise<string[]> {
    const added = await Promise.all(paths.map((path) => this.stage(path).catch((e: Error): PdfItem => ({ id: randomUUID(), name: basename(path), reason: `Couldn’t read the file: ${e.message}.` }))))
    this.items = [...added.map((pdf) => ({ ...pdf })), ...this.items]
    this.onChange()
    return added.filter((pdf) => this.staged.has(pdf.id)).map((pdf) => pdf.id)
  }

  read = (id: string): Promise<Uint8Array> => {
    if (!this.staged.has(id)) throw new Error('This PDF is no longer listed.')
    return readFile(this.path(id))
  }

  /** about: what the PDF says, or why it can't be read. */
  async identify(id: string, about: PdfAbout | string) {
    const item = this.items.find((i) => i.id === id)
    if (!item) return
    const answer = typeof about === 'string' ? { reason: about } : await identify(readingOf(about, item.name))
    if (!this.items.includes(item)) return   // taken off the list meanwhile
    if ('paper' in answer && !this.fetched.has(this.target(answer.paper))) {
      // So the reader opens it. A copy that's there already may have marks.
      item.placed = await this.fetched.add(this.target(answer.paper), this.path(id)).then(() => true, () => false)
    }
    Object.assign(item, answer)
    this.onChange()
  }

  /** The copy in Collections, if there is one. */
  private target = (paper: Paper) => this.library.copyOf(paper) ?? paper

  /** Into Collections, with the PDF. One that's collected without a PDF gets this one. */
  async add(id: string) {
    const item = this.items.find((i) => i.id === id)
    if (!item?.paper) return
    const { paper } = item
    const target = this.target(paper)
    if (this.library.isSaved(target)) return
    // Read and marked here since, perhaps.
    const source = item.placed && this.fetched.has(target) ? this.fetched.file(target) : this.path(id)
    await this.savePdf(target, source)
    if (target === paper) void this.library.complete(paper)
  }

  private async savePdf(paper: Paper, source: string) {
    await this.library.savePdf(paper, source)
    await this.onMoved(source, this.library.folder!.file(paper))
  }

  /** The ones "Add all" is for. */
  private addable = () => this.items.filter(({ paper }) => paper && !this.library.isSaved(this.target(paper)))

  /** Returns what couldn't be added. */
  async addAll(): Promise<string[]> {
    const problems: string[] = []
    for (const { id, name } of this.addable()) await this.add(id).catch((e: Error) => problems.push(`${name}: ${e.message}`))
    return problems
  }

  dismiss(ids: string[]) {
    this.items = this.items.filter((i) => !ids.includes(i.id))
    this.onChange()
    return Promise.all(ids.map((id) => this.unstage(id)))
  }

  /** All but the ones still being read. */
  clearPdfs = () => this.dismiss(this.items.filter((i) => i.paper || i.reason).map((i) => i.id))

  // MARK: By hand

  /** pdf: the id of a staged one. Returns the paper that was already in Collections, if there was one with the same DOI. */
  async addManual(draft: ManualDraft, pdf?: string): Promise<Paper | undefined> {
    if (draftProblem(draft)) throw new Error('Some fields aren’t filled in right.')
    const paper = manualPaper(draft, new Date())
    const existing = this.library.copyOf(paper)
    if (pdf && !(existing && this.library.isSaved(existing))) await this.savePdf(existing ?? paper, this.path(pdf))
    else if (!existing) this.library.add(paper)
    if (pdf) await this.dismiss([pdf])
    return existing
  }
}
