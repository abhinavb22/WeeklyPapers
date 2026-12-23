import type { Command } from '../main/menu'
import type { ReaderView } from '../main/reader'
import { createPdfClient } from '../pdf/client'
import type { Mark, NewMark, PageSize, RGB } from '../pdf/types'
import type { PrintedNote } from '../main/notes'
import { undoTyping } from './notes/editor'
import { told } from './notes/notePages'
import { useSyncExternalStore } from 'react'
import { MOST_PANES } from './layouts'
import { Viewer, type Place } from './viewer'

/** MarkColor in App/Views/WebAndPDF.swift. */
export const COLORS = {
  Yellow: [255, 219, 51], Green: [115, 219, 102], Blue: [115, 179, 255], Pink: [255, 128, 179], Purple: [184, 140, 255],
} satisfies Record<string, RGB>
export type ColorName = keyof typeof COLORS
export type Tool = 'highlight' | 'underline' | 'erase'
export type Pane = 'comments' | 'marks'

const SAVE_DELAY = 1500
const SEARCH_DELAY = 200

const ELSEWHERE = ['readingList', 'open', 'folder', 'weekly', 'refresh', 'settings', 'updates'] as const
type ReaderCommand = Exclude<Command, (typeof ELSEWHERE)[number]>
const isReaderCommand = (command: Command): command is ReaderCommand => !(ELSEWHERE as readonly Command[]).includes(command)

/** Remembered on this computer, under the Mac app's names. */
const remembered = (key: string) => localStorage.getItem(key)
const remember = (key: string, value: string) => localStorage.setItem(key, value)

/** Another view of the same PDF, in a pane or (popped) a window of its own. */
export interface PdfCopy { id: string; popped: boolean }
/** How a copy is shown, for its window's buttons. */
type Look = Pick<Viewer, 'zoom' | 'fitting' | 'columns'>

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
  commenting?: ({ mark: Mark } | { lines: NewMark['lines'] }) & { /** Asked in this copy's window. */ copy?: string }
  marks: Mark[]
  canUndo: boolean
  canRedo: boolean
  /** The find bar is open. focus goes up each time it's asked for again. */
  finding?: { query: string; searching: boolean; count: number; current: number; focus: number }
  pane?: Pane
  /** The notes are beside the PDF, or (notesOut) in a window of their own. */
  notes: boolean
  notesOut: boolean
  copies: PdfCopy[]
  looks: Record<string, Look>
  columns: boolean
  /** columns, fitting and zoom are those of the pane last used. The page or column follows its width. */
  fitting: boolean
  zoom: number
  /** The main pane's. */
  mainZoom: number
  page: number
  pageCount: number
}

interface Step { undo: () => Promise<void>; redo: () => Promise<void> }

/** The open PDF: its marks, its saving, and what the toolbar shows. */
export class ReaderSession {
  state: ReaderState = {
    view: { stage: { at: 'loading' }, labels: [] }, status: '', marks: [], canUndo: false, canRedo: false, fitting: true, zoom: 1, mainZoom: 1, notesOut: false, copies: [], looks: {}, page: 0, pageCount: 0,
    color: Object.keys(COLORS).find((c) => c.toLowerCase() === remembered('markColor')) as ColorName | undefined ?? 'Yellow',
    pane: remembered('showCommentsPane') === 'false' ? undefined : this.lastPane,
    notes: remembered('showPaperNotes') === 'true',
    columns: remembered('pdfViewMode') === 'column',
  }
  /** The main one, which comments and the marks pane follow. */
  viewer!: Viewer
  private copies = new Map<string, Viewer>()
  /** Where popped-out copies were in their panes. */
  private places = new Map<string, Place>()
  /** The one last used, which the tools act on. */
  private active!: Viewer
  /** The one Find looks in. */
  private finder!: Viewer
  /** The window in front. */
  private front: Window = window
  private sizes?: PageSize[]
  /** The standalone note beside the PDF, kept when the notes change windows. '' while choosing one. */
  standalone?: string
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
    const viewer = this.viewer = this.active = this.finder = new Viewer(this.pdf, scroller, pages)
    viewer.columns = this.state.columns
    viewer.onChange = () => {
      const page = viewer.currentPage
      if (this.state.name && page !== this.state.page) remember(this.pageKey, String(page))
      this.set({ mainZoom: viewer.zoom, page, pageCount: viewer.pageCount, marks: viewer.marks })
      this.showLook(viewer)
    }
    this.connect(viewer)
    window.addEventListener('beforeunload', (e) => {
      if (!this.dirty) return
      e.preventDefault()
      void this.save().then(() => { if (!this.dirty) window.close() })
    })
    this.listen(window, () => { if (this.isPopped(this.active)) this.activate(this.viewer) })
    window.api.reader.onNotePages((note, remove) => void this.changeNotePages(note, remove).then((changed) => this.set({ status: told(changed, remove) }),
      (e: Error) => this.set({ status: `Couldn’t change the notes in the paper: ${e.message}` })))
    window.api.reader.onDockNotes(() => this.dockNotes())
    window.addEventListener('dragover', (e) => e.preventDefault())
    window.addEventListener('drop', (e) => {
      e.preventDefault()
      const [file] = e.dataTransfer?.files ?? []
      if (file) void window.api.reader.drop(file)
    })
    window.api.reader.onView(this.show)
    void window.api.reader.view().then(this.show)
  }

  private connect(viewer: Viewer) {
    viewer.onSelected = () => { if (this.state.tool && viewer.hasSelection) this.mark(this.state.tool) }
    viewer.onPress = (mark) => {
      if (this.state.tool !== 'erase') return false
      this.remove([mark])
      return true
    }
    viewer.onContext = (mark) => { this.activate(viewer); void this.contextMenu(mark) }
    viewer.onUse = () => this.activate(viewer)
  }

  /** What every window of the reader needs. focused: it came to the front. */
  listen(target: Window, focused: () => void): () => void {
    const stop = new AbortController(), { signal } = stop
    target.addEventListener('focus', () => {
      this.front = target
      focused()
      if (target !== window) window.dispatchEvent(new Event('focus'))   // notes look for changes made elsewhere
    }, { signal })
    target.addEventListener('copy', (e) => {
      if (this.state.commenting || this.isTyping() || !this.active.hasSelection) return
      e.preventDefault()
      e.clipboardData!.setData('text/plain', this.active.selectedText())
    }, { signal })
    target.addEventListener('keydown', (e) => this.onKey(e), { signal })
    return () => { stop.abort(); if (this.front === target) this.front = window }
  }

  /** Set by the reader's page. */
  onKey: (e: KeyboardEvent) => void = () => {}

  /** Typing in the window in front, so its own undo and copy apply. */
  isTyping = () => this.front.document.activeElement?.matches('input, textarea, .note-text') ?? false

  // MARK: Panes

  private isPopped = (viewer: Viewer) => this.state.copies.some((c) => c.popped && this.copies.get(c.id) === viewer)

  /** The tools act on one pane at a time, so text is selected in one at a time. */
  private activate(viewer: Viewer) {
    if (viewer === this.active) return
    const before = this.active
    this.active = viewer
    if (before.hasSelection) before.clearSelection()
    this.showLook(viewer)
  }

  /** A copy's window, or one of its buttons, is being used. */
  use(copy: string) {
    const viewer = this.copies.get(copy)
    if (viewer) this.activate(viewer)
  }

  private showLook(viewer: Viewer) {
    const { zoom, fitting, columns } = viewer
    if (viewer === this.active) this.set({ zoom, fitting, columns })
    for (const [id, copy] of this.copies) if (copy === viewer) {
      const old = this.state.looks[id]
      if (old?.zoom !== zoom || old.fitting !== fitting || old.columns !== columns) this.set({ looks: { ...this.state.looks, [id]: { zoom, fitting, columns } } })
    }
  }

  /** How many are in the reader's window. */
  get paneCount() {
    const { copies, notes, notesOut, view } = this.state
    return 1 + copies.filter((c) => !c.popped).length + (notes && !notesOut && view.paper ? 1 : 0)
  }

  /** Opens at the main pane's page, in the way it's shown. */
  addCopy() {
    if (this.paneCount < MOST_PANES) this.set({ copies: [...this.state.copies, { id: crypto.randomUUID(), popped: false }] })
  }

  /** Called when a copy is drawn, in a pane or a window. Returns how to put it away. */
  openCopy = (id: string, scroller: HTMLElement, pages: HTMLElement) => {
    const viewer = new Viewer(this.pdf, scroller, pages)
    this.copies.set(id, viewer)
    viewer.onChange = () => this.showLook(viewer)
    this.connect(viewer)
    const place = this.places.get(id) ?? { page: this.viewer.currentPage, down: -12, across: 0, columns: this.viewer.columns, column: 0 }
    if (this.sizes) void viewer.showAt(this.sizes, place)
    if (this.places.delete(id)) this.activate(viewer)
    return () => {
      if (this.copies.get(id) === viewer) this.copies.delete(id)
      if (this.active === viewer) { this.active = this.viewer; this.showLook(this.viewer) }
      if (this.finder === viewer) this.finder = this.viewer
      viewer.destroy()
    }
  }

  closeCopy(id: string) { this.set({ copies: this.state.copies.filter((c) => c.id !== id) }) }

  popOut(id: string) {
    this.places.set(id, this.copies.get(id)!.whereabouts)
    this.set({ copies: this.state.copies.map((c) => c.id === id ? { ...c, popped: true } : c) })
  }

  detachNotes() { this.set({ notesOut: true }) }

  /** Back beside the PDF, where the last copy makes room if it has to. */
  dockNotes() {
    if (!this.state.notesOut) return
    this.makeRoom()
    this.set({ notesOut: false })
  }

  private makeRoom() {
    if (this.paneCount < MOST_PANES) return
    const last = this.state.copies.findLast((c) => !c.popped)
    if (last) this.closeCopy(last.id)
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
      this.sizes = sizes
      this.set({ name, error: undefined, status: '', canUndo: false, canRedo: false })
      const page = Number(remembered(this.pageKey) ?? 0)
      await Promise.all([this.viewer.show(sizes, page), ...[...this.copies.values()].map((c) => c.show(sizes, page))])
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

  /** The PDF open here is the paper's own, not a supplementary one. */
  get showsPaper() { return this.state.name !== undefined && this.state.view.paper !== undefined && !this.state.view.supplement }
  /** Of the first page. */
  get pageSize() { return this.sizes?.[0] }

  /** The note's pages go at the end of the PDF, in place of any there, or those are only taken away. Undo starts afresh, as its marks may have been on them. */
  changeNotePages(note: PrintedNote, remove: boolean): Promise<{ removed: number; added: number }> {
    const change = this.saving.then(async () => {
      if (!this.sizes) throw new Error('The PDF isn’t open yet.')
      const pages = remove ? undefined : await window.api.notes.pdf(note, this.sizes[0])
      clearTimeout(this.saveTimer)
      const unsaved = this.dirty
      try {
        for (;;) {
          this.dirty = false
          const { bytes, ...counts } = await this.pdf.withNotes(pages)
          const result = bytes && await window.api.reader.write(bytes)
          if (result && !result.ok) throw new Error(result.error)
          if (!bytes) { this.dirty ||= unsaved; return counts }
          if (this.dirty) continue   // marked meanwhile
          // Marks made from here on reach the engine after it has opened the new PDF.
          const opening = this.pdf.open(bytes)
          this.done = []
          this.undone = []
          const sizes = this.sizes = await opening
          this.set({ status: 'Saved', error: undefined, canUndo: false, canRedo: false })
          await Promise.all([this.viewer, ...this.copies.values()].map((v) => {
            const place = v.whereabouts
            return v.showAt(sizes, { ...place, page: Math.min(place.page, sizes.length - 1) })
          }))
          if (this.state.finding) void this.search()
          return counts
        }
      } catch (e) {
        this.dirty ||= unsaved
        throw e
      } finally {
        if (this.dirty) this.saveTimer = window.setTimeout(() => this.save(), SAVE_DELAY)
      }
    })
    this.saving = change.then(() => {}, () => {})
    return change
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
    await Promise.all([this.viewer, ...this.copies.values()].map((v) => v.marksChanged()))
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

  private async add(kind: NewMark['kind'], comment = '', lines = this.active.selectedLines()) {
    this.active.clearSelection()
    await this.changed(this.pdf.addMark({ kind, color: COLORS[this.state.color], comment, lines }).then((ids) =>
      this.did({ undo: () => this.pdf.setRemoved(ids, true), redo: () => this.pdf.setRemoved(ids, false) })))
  }

  remove(marks: Mark[]) {
    const ids = marks.map((m) => m.id)
    if (ids.length) this.perform({ undo: () => this.pdf.setRemoved(ids, false), redo: () => this.pdf.setRemoved(ids, true) })
  }

  private eraseSelected() {
    const lines = this.active.selectedLines()
    this.active.clearSelection()
    this.remove(this.state.marks.filter((m) => m.kind !== 'note' && lines.some(({ page, rect }) => page === m.page
      && m.rects.some((r) => r.left < rect.right && r.right > rect.left && r.top < rect.bottom && r.bottom > rect.top))))
  }

  // MARK: Tools

  setColor(color: ColorName) {
    remember('markColor', color.toLowerCase())
    this.set({ color })
  }

  /** On the selected text. */
  private mark(tool: Tool) {
    if (tool === 'erase') this.eraseSelected()
    else void this.add(tool)
  }

  /** With text selected, marks it now; otherwise the tool stays on for every selection. */
  private toolTapped(tool: Tool) {
    if (!this.state.tool && this.active.hasSelection) this.mark(tool)
    else this.set({ tool: this.state.tool === tool ? undefined : tool })
  }

  private beginComment() {
    if (this.active.hasSelection) this.set({ commenting: { lines: this.active.selectedLines(), copy: this.poppedCopy } })
    else this.set({ status: 'Select some text first, then click Comment.' })
  }

  /** The one in front, if it has a window of its own. */
  private get poppedCopy() { return this.state.copies.find((c) => c.popped && this.copies.get(c.id) === this.active)?.id }

  edit(mark: Mark) { this.set({ commenting: { mark, copy: this.poppedCopy } }) }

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
    if (!this.active.hasSelection) return
    const { color } = this.state
    const chosen = await window.api.menu(['Copy', `Highlight (${color})`, `Underline (${color})`, 'Add Comment…'])
    if (chosen === 0) this.front.document.execCommand('copy')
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
    if (notes) this.makeRoom()
    remember('showPaperNotes', String(notes))
    // An empty marks pane would only take room from the PDF.
    this.set({ notes, notesOut: false, pane: notes && !this.state.marks.length ? undefined : this.state.pane })
  }

  /** The selected text on one line, and its page, for a quote. */
  quote(): { text: string; page: number } | undefined {
    const text = this.active.selectedText().replace(/\s+/g, ' ').trim()
    return text ? { text, page: this.active.selectedLines()[0].page + 1 } : undefined
  }

  private toggleColumns() {
    const columns = !this.state.columns
    remember('pdfViewMode', columns ? 'column' : 'page')
    this.active.setColumns(columns)
    this.showLook(this.active)
  }

  // MARK: Find

  private openFind() {
    const { finding } = this.state
    // The bar is in the reader's window.
    const looksIn = this.isPopped(this.active) ? this.viewer : this.active
    if (looksIn !== this.finder) void this.finder.search('')
    this.finder = looksIn
    this.set({ finding: finding ? { ...finding, focus: finding.focus + 1 } : { query: '', searching: false, count: 0, current: -1, focus: 0 } })
  }

  find(query: string) {
    this.set({ finding: { ...this.state.finding!, query, searching: true } })
    clearTimeout(this.searchTimer)
    this.searchTimer = window.setTimeout(() => this.search(), SEARCH_DELAY)
  }

  private async search() {
    clearTimeout(this.searchTimer)
    if (await this.finder.search(this.state.finding?.query ?? '')) this.showFound()
  }

  private showFound() {
    const { finding } = this.state
    if (finding) this.set({ finding: { ...finding, searching: false, count: this.finder.matches.length, current: this.finder.match } })
  }

  async step(by: number) {
    const { finding } = this.state
    if (!finding) return this.openFind()
    if (finding.searching) return this.search()   // Enter pressed before the pause
    this.finder.stepMatch(by)
    this.showFound()
  }

  closeFind() {
    clearTimeout(this.searchTimer)
    this.set({ finding: undefined })
    void this.finder.search('')
  }

  // MARK: Commands (toolbar, menu and keyboard)

  run = (command: Command) => {
    if (!isReaderCommand(command)) return void window.api.run(command)
    if ((command === 'undo' || command === 'redo') && this.isTyping()) return undoTyping(command, this.front.document)
    if (this.state.commenting || !this.state.name) return
    const viewer = this.active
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
    if (this.state.finding && this.isTyping()) return this.closeFind()
    this.set({ tool: undefined })
    this.active.clearSelection()
  }
}

export const KIND_NAMES = { highlight: 'Highlight', underline: 'Underline', note: 'Note', drawing: 'Drawing', other: 'Markup' }

export const useSession = (session: ReaderSession) => useSyncExternalStore(session.subscribe, () => session.state)
