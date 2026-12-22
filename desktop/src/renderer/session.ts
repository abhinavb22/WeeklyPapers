import type { OpenedPdf } from '../main/files'
import type { Command } from '../main/menu'
import { createPdfClient } from '../pdf/client'
import type { Mark, NewMark, RGB } from '../pdf/types'
import { Viewer } from './viewer'

/** MarkColor in App/Views/WebAndPDF.swift. */
export const COLORS = {
  Yellow: [255, 219, 51], Green: [115, 219, 102], Blue: [115, 179, 255], Pink: [255, 128, 179], Purple: [184, 140, 255],
} satisfies Record<string, RGB>
export type ColorName = keyof typeof COLORS
type Tool = 'highlight' | 'underline'

const SAVE_DELAY = 1500

type ReaderCommand = Exclude<Command, 'folder' | 'weekly' | 'refresh' | 'find' | 'settings'>
const isReaderCommand = (command: Command): command is ReaderCommand => !['folder', 'weekly', 'refresh', 'find', 'settings'].includes(command)

export interface ReaderState {
  name?: string
  tool?: Tool
  color: ColorName
  status: string
  error?: { message: string; unsaved: boolean }
  /** The comment box is open, for a mark or for newly selected lines. */
  commenting?: { mark: Mark } | { lines: NewMark['lines'] }
  zoom: number
  page: number
  pageCount: number
}

/** The open PDF: its marks, its saving, and what the toolbar shows. */
export class ReaderSession {
  state: ReaderState = { color: 'Yellow', status: '', zoom: 1, page: 0, pageCount: 0 }
  private pdf = createPdfClient()
  private viewer!: Viewer
  private listeners = new Set<() => void>()
  private dirty = false
  private saveTimer = 0
  private saving: Promise<void> = Promise.resolve()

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
    viewer.onChange = () => this.set({ zoom: viewer.zoom, page: viewer.currentPage, pageCount: viewer.pageCount })
    viewer.onSelected = () => { if (this.state.tool && viewer.hasSelection) void this.add(this.state.tool) }
    viewer.onMarkMenu = (mark) => this.set({ commenting: { mark } })
    window.addEventListener('beforeunload', (e) => {
      if (!this.dirty) return
      e.preventDefault()
      void this.save().then(() => { if (!this.dirty) window.close() })
    })
    window.addEventListener('copy', (e) => {
      if (this.state.commenting || !viewer.hasSelection) return
      e.preventDefault()
      e.clipboardData!.setData('text/plain', viewer.selectedText())
    })
    void window.api.initial().then((opened) => this.show(opened))
  }

  // MARK: Opening and saving

  private async show(opened: OpenedPdf | null) {
    if (!opened) return
    try {
      const sizes = await this.pdf.open(opened.bytes)
      this.dirty = false
      document.title = opened.name
      this.set({ name: opened.name, error: undefined, status: '' })
      await this.viewer.show(sizes)
    } catch (e) {
      this.set({ error: { message: (e as Error).message, unsaved: false } })
    }
  }

  private async open() {
    await this.save()
    if (!this.dirty) await this.show(await window.api.open())
  }

  /** Saves one at a time; marks made while saving stay unsaved for the next round. */
  private save(): Promise<void> {
    clearTimeout(this.saveTimer)
    return this.saving = this.saving.then(async () => {
      if (!this.dirty) return
      this.dirty = false
      this.set({ status: 'Saving…' })
      const result = await this.pdf.save().then(window.api.save).catch((e: Error) => ({ ok: false as const, error: e.message }))
      if (!result.ok) {
        this.dirty = true
        this.set({ status: 'Not saved', error: { message: result.error, unsaved: true } })
      } else if (!this.dirty) {
        this.set({ status: 'Saved' })
      }
    })
  }

  private async saveCopy() {
    clearTimeout(this.saveTimer)
    await this.saving
    const wasDirty = this.dirty
    this.dirty = false
    const result = await this.pdf.save().then(window.api.saveCopy).catch((e: Error) => ({ ok: false as const, error: e.message }))
    if (result?.ok) {
      document.title = result.name
      this.set({ name: result.name, error: undefined, status: 'Saved' })
    } else {
      this.dirty ||= wasDirty
      if (result) this.set({ error: { message: result.error, unsaved: true } })
    }
  }

  discardAndClose() {
    this.dirty = false
    window.close()
  }

  private async changed(change: Promise<void>) {
    this.dirty = true
    this.set({ status: 'Edited' })
    await change
    clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => this.save(), SAVE_DELAY)
    await this.viewer.marksChanged()
  }

  // MARK: Marks

  setColor(color: ColorName) { this.set({ color }) }

  private async add(kind: Tool, comment = '', lines = this.viewer.selectedLines()) {
    this.viewer.clearSelection()
    await this.changed(this.pdf.addMark({ kind, color: COLORS[this.state.color], comment, lines }))
  }

  /** With text selected, marks it now; otherwise the tool stays on for every selection. */
  private toolTapped(kind: Tool) {
    if (!this.state.tool && this.viewer.hasSelection) void this.add(kind)
    else this.set({ tool: this.state.tool === kind ? undefined : kind })
  }

  private beginComment() {
    if (this.viewer.hasSelection) this.set({ commenting: { lines: this.viewer.selectedLines() } })
    else this.set({ status: 'Select some text first, then click Comment.' })
  }

  finishComment(answer: 'ok' | 'remove' | 'cancel', text: string) {
    const target = this.state.commenting!
    this.set({ commenting: undefined })
    text = text.trim()
    if ('lines' in target) {
      if (answer === 'ok') void this.add('highlight', text, target.lines)
    } else if (answer === 'remove') {
      void this.changed(this.pdf.removeMark(target.mark.id))
    } else if (answer === 'ok' && text !== target.mark.comment) {
      void this.changed(this.pdf.setComment(target.mark.id, text))
    }
  }

  // MARK: Commands (toolbar, menu and keyboard)

  run = (command: Command) => {
    if (!isReaderCommand(command)) return
    if (this.state.commenting || (!this.state.name && command !== 'open')) return
    const { viewer } = this
    const actions: Record<ReaderCommand, () => unknown> = {
      open: () => this.open(),
      saveCopy: () => this.saveCopy(),
      highlight: () => this.toolTapped('highlight'),
      underline: () => this.toolTapped('underline'),
      comment: () => this.beginComment(),
      zoomIn: () => viewer.setZoom(viewer.zoom * 1.2),
      zoomOut: () => viewer.setZoom(viewer.zoom / 1.2),
      fit: () => viewer.fit(),
    }
    void actions[command]()
  }

  escape() {
    this.set({ tool: undefined })
    this.viewer.clearSelection()
  }
}
