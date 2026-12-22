import type { Command } from '../main/menu'
import type { ReaderView } from '../main/reader'
import { createPdfClient } from '../pdf/client'
import type { Mark, NewMark, RGB } from '../pdf/types'
import { undoTyping } from './notes/editor'
import { Viewer } from './viewer'

/** MarkColor in App/Views/WebAndPDF.swift. */
export const COLORS = {
  Yellow: [255, 219, 51], Green: [115, 219, 102], Blue: [115, 179, 255], Pink: [255, 128, 179], Purple: [184, 140, 255],
} satisfies Record<string, RGB>
export type ColorName = keyof typeof COLORS
export type Tool = 'highlight' | 'underline' | 'erase'
export type Pane = 'comments' | 'marks'

const SAVE_DELAY = 1500
const SEARCH_DELAY = 200

const ELSEWHERE = ['readingList', 'open', 'folder', 'weekly', 'refresh', 'settings'] as const
type ReaderCommand = Exclude<Command, (typeof ELSEWHERE)[number]>
const isReaderCommand = (command: Command): command is ReaderCommand => !(ELSEWHERE as readonly Command[]).includes(command)

/** Remembered on this computer, under the Mac app's names. */
const remembered = (key: string) => localStorage.getItem(key)
const remember = (key: string, value: string) => localStorage.setItem(key, value)

export interface ReaderState {
  /** Where the PDF comes from. */
  view: ReaderView
  /** The file name of the PDF shown. */
  name?: string
  tool?: Tool
  color: ColorName
  status: string
  error?: { message: string; unsaved: boolean }
  /** The comment box is open, for a mark or for newly selected lines. */
  commenting?: { mark: Mark } | { lines: NewMark['lines'] }
  marks: Mark[]
  canUndo: boolean
  canRedo: boolean
  /** The find bar is open. focus goes up each time it's asked for again. */
  finding?: { query: string; searching: boolean; count: number; current: number; focus: number }
  pane?: Pane
  /** The notes are beside the PDF. */
  notes: boolean
  columns: boolean
  /** The page or column follows the window's width. */
  fitting: boolean
  zoom: number
  page: number
  pageCount: number
}

interface Step { undo: () => Promise<void>; redo: () => Promise<void> }

/** The open PDF: its marks, its saving, and what the toolbar shows. */
export class ReaderSession {
  state: ReaderState = {
    view: { stage: { at: 'loading' }, labels: [] }, status: '', marks: [], canUndo: false, canRedo: false, fitting: true, zoom: 1, page: 0, pageCount: 0,
    color: Object.keys(COLORS).find((c) => c.toLowerCase() === remembered('markColor')) as ColorName | undefined ?? 'Yellow',
    pane: remembered('showCommentsPane') === 'false' ? undefined : this.lastPane,
    notes: remembered('showPaperNotes') === 'true',
    columns: remembered('pdfViewMode') === 'column',
  }
  viewer!: Viewer
  private pdf = createPdfClient()
  private listeners = new Set<() => void>()
  /** The PDF shown, by Stage.key. */
  private shown = 0
  private dirty = false
  private saveTimer = 0
  private searchTimer = 0
  private saving: Promise<void> = Promise.resolve()
  private done: Step[] = []
  private undone: Step[] = []

  private get lastPane() { return remembered('marksPaneStyle') === 'list' ? 'marks' : 'comments' }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private set(change: Partial<ReaderState>) {
    if (Object.entries(change).every(([k, v]) => this.state[k as keyof ReaderState] === v)) return
    this.state = { ...this.state, ...change }
    for (const listener of this.listeners) listener()
  }

  attach(scroller: HTMLElement, pages: HTMLElement) {
    const viewer = this.viewer = new Viewer(this.pdf, scroller, pages)
    viewer.columns = this.state.columns
    viewer.onChange = () => {
      const page = viewer.currentPage
      if (this.state.name && page !== this.state.page) remember(this.pageKey, String(page))
      this.set({ zoom: viewer.zoom, fitting: viewer.fitting, page, pageCount: viewer.pageCount, marks: viewer.marks })
    }
    viewer.onSelected = () => { if (this.state.tool && viewer.hasSelection) this.use(this.state.tool) }
    viewer.onPress = (mark) => {
      if (this.state.tool !== 'erase') return false
      this.remove([mark])
      return true
    }
    viewer.onContext = (mark) => void this.contextMenu(mark)
    window.addEventListener('beforeunload', (e) => {
      if (!this.dirty) return
      e.preventDefault()
      void this.save().then(() => { if (!this.dirty) window.close() })
    })
    window.addEventListener('copy', (e) => {
      if (this.state.commenting || isEditing() || !viewer.hasSelection) return
      e.preventDefault()
      e.clipboardData!.setData('text/plain', viewer.selectedText())
    })
    window.addEventListener('dragover', (e) => e.preventDefault())
    window.addEventListener('drop', (e) => {
      e.preventDefault()
      const [file] = e.dataTransfer?.files ?? []
      if (file) void window.api.reader.drop(file)
    })
    window.api.reader.onView(this.show)
    void window.api.reader.view().then(this.show)
  }

  // MARK: Opening and saving

  private get pageKey() { return `lastPage.${this.state.view.supplement ? `supp:${this.state.view.paper!.id}/` : this.state.view.paper?.id ?? ''}${this.state.view.supplement || !this.state.view.paper ? this.state.name : ''}` }

  private show = (view: ReaderView) => {
    this.set({ view })
    if (view.paper) document.title = view.supplement?.name ?? view.paper.title
    if (view.stage.at === 'pdf' && view.stage.key !== this.shown) {
      this.shown = view.stage.key
      void this.load()
    }
  }

  private async load() {
    try {
      const { name, bytes } = await window.api.reader.read()
      const sizes = await this.pdf.open(bytes)
      this.dirty = false
      this.done = []
      this.undone = []
      if (!this.state.view.paper) document.title = name
      this.set({ name, error: undefined, status: '', canUndo: false, canRedo: false })
      await this.viewer.show(sizes, Number(remembered(this.pageKey) ?? 0))
    } catch (e) {
      this.set({ name: undefined, error: { message: (e as Error).message, unsaved: false } })
    }
  }

  /** Saves one at a time; marks made while saving stay unsaved for the next round. */
  private save(): Promise<void> {
    clearTimeout(this.saveTimer)
    return this.saving = this.saving.then(async () => {
      if (!this.dirty) return
      this.dirty = false
      this.set({ status: 'Saving…' })
      const result = await this.pdf.save().then(window.api.reader.write).catch((e: Error) => ({ ok: false as const, error: e.message }))
      if (!result.ok) {
        this.dirty = true
        this.set({ status: 'Not saved', error: { message: result.error, unsaved: true } })
      } else if (!this.dirty) {
        this.set({ status: 'Saved', error: undefined })
      }
    })
  }

  /** Copies the PDF, with its marks, into the user's folder. */
  private async saveFile() {
    if (!this.state.view.paper || this.state.view.paper.saved || this.state.view.supplement) return
    await this.save()
    if (!this.dirty) await (this.saving = this.saving.then(window.api.reader.save))
  }

  async unsave() {
    await this.save()
    if (!this.dirty) await (this.saving = this.saving.then(window.api.reader.unsave))
  }

  /** The reader stays with its own file, unless marks can't be saved there. */
  private async saveCopy() {
    await this.save()
    const move = this.dirty
    if (move) this.dirty = false
    const result = await this.pdf.save().then((bytes) => window.api.reader.saveCopy(bytes, move)).catch((e: Error) => ({ ok: false as const, error: e.message }))
    if (result?.ok) {
      if (move) this.set({ name: result.name, error: undefined, status: 'Saved' })
      else this.set({ status: `Copy saved as ${result.name}` })
    } else {
      this.dirty ||= move
      if (result) this.set({ error: { message: result.error, unsaved: move } })
    }
  }

  discardAndClose() {
    this.dirty = false
    window.close()
  }

  // MARK: Changes, with undo

  private async changed(change: Promise<void>) {
    this.dirty = true
    this.set({ status: 'Edited' })
    await change
    clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => this.save(), SAVE_DELAY)
    this.set({ canUndo: this.done.length > 0, canRedo: this.undone.length > 0 })
    await this.viewer.marksChanged()
  }

  private did(step: Step) {
    this.done.push(step)
    this.undone = []
  }

  private perform(step: Step) {
    this.did(step)
    void this.changed(step.redo())
  }

  private stepBack(from: Step[], to: Step[], way: keyof Step) {
    const step = from.pop()
    if (!step) return
    to.push(step)
    void this.changed(step[way]())
  }

  private async add(kind: NewMark['kind'], comment = '', lines = this.viewer.selectedLines()) {
    this.viewer.clearSelection()
    await this.changed(this.pdf.addMark({ kind, color: COLORS[this.state.color], comment, lines }).then((ids) =>
      this.did({ undo: () => this.pdf.setRemoved(ids, true), redo: () => this.pdf.setRemoved(ids, false) })))
  }

  remove(marks: Mark[]) {
    const ids = marks.map((m) => m.id)
    if (ids.length) this.perform({ undo: () => this.pdf.setRemoved(ids, false), redo: () => this.pdf.setRemoved(ids, true) })
  }

  private eraseSelected() {
    const lines = this.viewer.selectedLines()
    this.viewer.clearSelection()
    this.remove(this.state.marks.filter((m) => m.kind !== 'note' && lines.some(({ page, rect }) => page === m.page
      && m.rects.some((r) => r.left < rect.right && r.right > rect.left && r.top < rect.bottom && r.bottom > rect.top))))
  }

  // MARK: Tools

  setColor(color: ColorName) {
    remember('markColor', color.toLowerCase())
    this.set({ color })
  }

  /** On the selected text. */
  private use(tool: Tool) {
    if (tool === 'erase') this.eraseSelected()
    else void this.add(tool)
  }

  /** With text selected, marks it now; otherwise the tool stays on for every selection. */
  private toolTapped(tool: Tool) {
    if (!this.state.tool && this.viewer.hasSelection) this.use(tool)
    else this.set({ tool: this.state.tool === tool ? undefined : tool })
  }

  private beginComment() {
    if (this.viewer.hasSelection) this.set({ commenting: { lines: this.viewer.selectedLines() } })
    else this.set({ status: 'Select some text first, then click Comment.' })
  }

  edit(mark: Mark) { this.set({ commenting: { mark } }) }

  finishComment(ok: boolean, text: string) {
    const target = this.state.commenting!
    this.set({ commenting: undefined })
    text = text.trim()
    if (!ok) return
    if ('lines' in target) void this.add('highlight', text, target.lines)
    else if (text !== target.mark.comment) {
      const { id, comment } = target.mark
      this.perform({ undo: () => this.pdf.setComment(id, comment), redo: () => this.pdf.setComment(id, text) })
    }
  }

  async markMenu(mark: Mark) {
    const chosen = await window.api.menu([mark.comment ? 'Edit Comment…' : 'Add Comment…', `Remove ${KIND_NAMES[mark.kind]}`])
    if (chosen === 0) this.edit(mark)
    if (chosen === 1) this.remove([mark])
  }

  private async contextMenu(mark?: Mark) {
    if (mark) return this.markMenu(mark)
    if (!this.viewer.hasSelection) return
    const { color } = this.state
    const chosen = await window.api.menu(['Copy', `Highlight (${color})`, `Underline (${color})`, 'Add Comment…'])
    if (chosen === 0) document.execCommand('copy')
    if (chosen === 1 || chosen === 2) void this.add(chosen === 1 ? 'highlight' : 'underline')
    if (chosen === 3) this.beginComment()
  }

  goTo(mark: Mark) { this.viewer.reveal(mark.page, mark.rects[0]) }

  // MARK: Pane and view

  showPane(pane?: Pane) {
    remember('showCommentsPane', String(pane !== undefined))
    if (pane) remember('marksPaneStyle', pane === 'marks' ? 'list' : 'margin')
    this.set({ pane })
  }

  private toggleNotes() {
    if (!this.state.view.paper) return this.set({ status: 'Notes belong to papers in the app. Open this one from Collections.' })
    const notes = !this.state.notes
    remember('showPaperNotes', String(notes))
    // An empty marks pane would only take room from the PDF.
    this.set({ notes, pane: notes && !this.state.marks.length ? undefined : this.state.pane })
  }

  /** The selected text on one line, and its page, for a quote. */
  quote(): { text: string; page: number } | undefined {
    const text = this.viewer.selectedText().replace(/\s+/g, ' ').trim()
    return text ? { text, page: this.viewer.selectedLines()[0].page + 1 } : undefined
  }

  private toggleColumns() {
    const columns = !this.state.columns
    remember('pdfViewMode', columns ? 'column' : 'page')
    this.set({ columns })
    this.viewer.setColumns(columns)
  }

  // MARK: Find

  private openFind() {
    const { finding } = this.state
    this.set({ finding: finding ? { ...finding, focus: finding.focus + 1 } : { query: '', searching: false, count: 0, current: -1, focus: 0 } })
  }

  find(query: string) {
    this.set({ finding: { ...this.state.finding!, query, searching: true } })
    clearTimeout(this.searchTimer)
    this.searchTimer = window.setTimeout(() => this.search(), SEARCH_DELAY)
  }

  private async search() {
    clearTimeout(this.searchTimer)
    if (await this.viewer.search(this.state.finding?.query ?? '')) this.showFound()
  }

  private showFound() {
    const { finding } = this.state
    if (finding) this.set({ finding: { ...finding, searching: false, count: this.viewer.matches.length, current: this.viewer.match } })
  }

  async step(by: number) {
    const { finding } = this.state
    if (!finding) return this.openFind()
    if (finding.searching) return this.search()   // Enter pressed before the pause
    this.viewer.stepMatch(by)
    this.showFound()
  }

  closeFind() {
    clearTimeout(this.searchTimer)
    this.set({ finding: undefined })
    void this.viewer.search('')
  }

  // MARK: Commands (toolbar, menu and keyboard)

  run = (command: Command) => {
    if (!isReaderCommand(command)) return void window.api.run(command)
    if ((command === 'undo' || command === 'redo') && isEditing()) return undoTyping(command)
    if (this.state.commenting || !this.state.name) return
    const { viewer } = this
    const actions: Record<ReaderCommand, () => unknown> = {
      saveFile: () => this.saveFile(),
      saveCopy: () => this.saveCopy(),
      highlight: () => this.toolTapped('highlight'),
      underline: () => this.toolTapped('underline'),
      erase: () => this.toolTapped('erase'),
      comment: () => this.beginComment(),
      undo: () => this.stepBack(this.done, this.undone, 'undo'),
      redo: () => this.stepBack(this.undone, this.done, 'redo'),
      find: () => this.openFind(),
      findNext: () => this.step(1),
      findPrevious: () => this.step(-1),
      zoomIn: () => viewer.setZoom(viewer.zoom * 1.2),
      zoomOut: () => viewer.setZoom(viewer.zoom / 1.2),
      fit: () => viewer.fit(),
      columns: () => this.toggleColumns(),
      notes: () => this.toggleNotes(),
      marks: () => this.showPane(this.state.pane ? undefined : this.lastPane),
    }
    void actions[command]()
  }

  escape() {
    if (this.state.finding && isEditing()) return this.closeFind()
    this.set({ tool: undefined })
    this.viewer.clearSelection()
  }
}

export const KIND_NAMES = { highlight: 'Highlight', underline: 'Underline', note: 'Note', drawing: 'Drawing', other: 'Markup' }

export const isEditing = () => document.activeElement?.matches('input, textarea, .note-text') ?? false
