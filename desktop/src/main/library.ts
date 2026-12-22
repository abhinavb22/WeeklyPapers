// Collections, labels, the reading list and the folder with the PDFs.
import {
  addPaper, collectionFinder, deleteLabel, emptyCollection, expired, mergeCollections, moveUnread, removePaper, renameLabel, setLabel, toggleListed,
  toggleRead, toggleRemoving, type Collection, type ReadingItem,
} from '../core/collection'
import { doiOf, pmidOf, type Paper } from '../core/papers'
import { fetchPmids } from '../core/pubmed'
import { fetchDetails } from '../core/topicSearch'
import { checkPdf } from './files'
import { Folder, type Backup } from './folder'
import type { JsonFile } from './store'

interface Files { folder: JsonFile<{ path: string }>; collection: JsonFile<Collection>; reading: JsonFile<{ items: ReadingItem[] }> }

export class Library {
  onChange = () => {}
  folder?: Folder
  /** The chosen folder can't be found: a disk or cloud drive isn't there. */
  missing = false
  /** From the paper's note. */
  noteSummary: (p: Paper) => string | undefined = () => undefined
  /** Taken out of Collections, maybe on another computer whose PDF is still being deleted. */
  wasRemoved: (p: Paper) => boolean = () => false
  /** Whether it's known what the other computers did. */
  upToDate: () => boolean = () => true
  collection: Collection
  reading: ReadingItem[]
  private lookedUp = new Set<string>()
  private tidying: Promise<void> = Promise.resolve()

  constructor(private files: Files, private trash: (path: string) => Promise<void>) {
    const path = files.folder.load()?.path
    if (path) this.folder = new Folder(path)
    this.collection = { ...emptyCollection(), ...files.collection.load() }
    this.reading = files.reading.load()?.items ?? []
  }

  stored = () => Promise.all(Object.values(this.files).map((f) => f.saved()))
  get found() { return { collection: this.files.collection.found, reading: this.files.reading.found } }
  get failedToSave() { return Object.values(this.files).some((f) => f.failed) }
  isSaved = (p: Paper) => this.folder?.isSaved(p) ?? false
  supplements = (p: Paper) => this.folder?.supplements(p) ?? []
  copyOf = (p: Paper) => collectionFinder(this.collection)(p)

  private set(collection: Collection) {
    if (collection === this.collection) return
    this.collection = collection
    this.files.collection.save(collection)
    this.onChange()
  }

  private setReading(items: ReadingItem[]) {
    this.reading = items
    this.files.reading.save({ items })
    this.onChange()
  }

  /** What the other computers have. */
  take({ collection, reading }: { collection?: Collection; reading?: ReadingItem[] }) {
    if (collection) this.set(collection)
    if (reading) this.setReading(reading)
  }

  // MARK: Folder

  async use(folder: Folder) {
    await folder.prepare()
    this.folder = folder
    this.missing = false
    this.files.folder.save({ path: folder.path })
    this.onChange()
  }

  restore(backup: Backup) {
    const find = collectionFinder(this.collection)
    const ids = new Map(backup.collection.papers.map((p) => [p.id, find(p)?.id ?? p.id]))
    this.set(mergeCollections(this.collection, backup.collection))
    const listed = new Set(this.reading.map((i) => i.id))
    const fresh = backup.reading.map((i) => ({ ...i, id: ids.get(i.id) ?? i.id })).filter((i) => !listed.has(i.id))
    const all = [...this.reading, ...fresh]
    this.setReading([...all.filter((i) => !i.read), ...all.filter((i) => i.read)])
  }

  /** Looks at the folder again, takes in papers saved there, and lets go of papers removed a week ago. */
  tidy(current: Paper[]): Promise<void> {
    return this.tidying = this.tidying.then(async () => {
      if (this.folder) {
        const missing = !await this.folder.look().then((changed) => { if (changed) this.onChange(); return true }, () => false)
        if (missing !== this.missing) { this.missing = missing; this.onChange() }
        for (const p of current) if (this.isSaved(p) && !this.wasRemoved(p)) this.add(p)
      }
      // With the folder away, the PDFs couldn't go to the Trash. Another computer may have brought a paper back.
      if (!this.missing && this.upToDate()) for (const id of expired(this.collection, Date.now())) {
        const paper = this.collection.papers.find((p) => p.id === id)
        if (paper) await this.remove(paper)
      }
    }).catch((e) => console.error('Couldn’t tidy Collections:', e))
  }

  async savePdf(p: Paper, source: string) {
    await this.folder!.save(p, source)
    this.add(p)
    this.onChange()
  }

  /** The PDF goes to the Trash; the paper stays. */
  async unsave(p: Paper) {
    await this.trash(this.folder!.file(p))
    await this.folder!.look()
    this.onChange()
  }

  // MARK: Supplementary files

  /** The paper joins Collections. */
  async addSupplements(p: Paper, paths: string[]) {
    await this.folder!.addSupplements(p, paths)
    if (this.supplements(p).length) this.add(p)
    this.onChange()
  }

  /** What's now the main PDF, if anything, becomes supplementary, and the PDF named (if any) the main one. moved: from where to where. */
  async setMain(p: Paper, name: string | undefined, moved: (from: string, to: string) => Promise<void>) {
    const folder = this.folder!, main = folder.file(p)
    // Checked first, so the main PDF stays when the other can't take its place.
    const from = name === undefined ? undefined : folder.supplement(p, name)
    if (from) await checkPdf(from)
    try {
      const demoted = await folder.demote(p)
      if (demoted) await moved(main, demoted)
      if (from) {
        await folder.promote(p, name!)
        await moved(from, main)
        this.add(p)
      }
    } finally {
      this.onChange()
    }
  }

  async removeSupplement(p: Paper, name: string) {
    await this.trash(this.folder!.supplement(p, name))
    await this.folder!.tidySupplements(p)
    this.onChange()
  }

  // MARK: Collections

  add(p: Paper) {
    this.set(addPaper(this.collection, p, Date.now()))
    void this.findPmids()
  }

  /** PubMed's own records don't say what's open access; Europe PMC's do. */
  async complete({ id }: Paper) {
    const pmid = pmidOf(this.collection.papers.find((p) => p.id === id) ?? { id } as Paper)
    const [full] = pmid ? await fetchDetails([pmid]).catch(() => []) : []
    if (full) this.set({ ...this.collection, papers: this.collection.papers.map((p) => p.id === id ? { ...p, isOpenAccess: full.isOpenAccess, pmcid: p.pmcid ?? full.pmcid } : p) })
  }

  async remove(p: Paper) {
    if (this.isSaved(p)) await this.unsave(p)
    if (await this.folder?.hasSupplements(p)) await this.trash(this.folder!.supplementFolder(p))
    this.set(removePaper(this.collection, p.id))
    if (this.reading.some((i) => i.id === p.id)) this.setReading(this.reading.filter((i) => i.id !== p.id))
  }

  toggleRemoving(id: string) { this.set(toggleRemoving(this.collection, id, Date.now())) }

  /** Labelling a paper collects it. */
  setLabel(p: Paper, label: string, on: boolean) {
    if (on) this.add(p)
    const copy = this.copyOf(p)
    if (copy) this.set(setLabel(this.collection, label, copy.id, on))
  }

  renameLabel(label: string, name: string) { this.set(renameLabel(this.collection, label, name)) }
  deleteLabel(label: string) { this.set(deleteLabel(this.collection, label)) }

  /** PMIDs show that two papers are the same. Ones too new for PubMed are tried again next time. */
  private async findPmids() {
    const papers = this.collection.papers.filter((p) => !pmidOf(p) && doiOf(p) && !this.lookedUp.has(p.id))
    if (!papers.length) return
    for (const p of papers) this.lookedUp.add(p.id)
    const found = await fetchPmids(papers.map((p) => doiOf(p).toLowerCase())).catch(() => new Map<string, string>())
    if (!found.size) return
    this.set({ ...this.collection, papers: this.collection.papers.map((p) => pmidOf(p) ? p : { ...p, pmid: found.get(doiOf(p).toLowerCase()) }) })
  }

  // MARK: Reading list

  toggleListed(id: string) {
    const paper = this.collection.papers.find((p) => p.id === id)
    if (paper) this.setReading(toggleListed(this.reading, paper, Date.now()))
  }
  toggleRead(id: string) { this.setReading(toggleRead(this.reading, id)) }
  moveUnread(id: string, before?: string) { this.setReading(moveUnread(this.reading, id, before)) }
}
