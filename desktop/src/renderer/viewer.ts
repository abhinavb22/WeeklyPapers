import { AxisLock } from './axisLock'
import type { PdfClient } from '../pdf/client'
import { caretAt, columnsOf, findText, lineRects, plainText, wordAt } from '../pdf/selection'
import type { Mark, NewMark, PageSize, PageText, Rect } from '../pdf/types'

const GAP = 12
const MIN_ZOOM = 0.25
const MAX_ZOOM = 6
/** Screen pixels per PDF point at 100%. */
const POINT = 96 / 72
const MAX_PIXELS = 16e6
const KEEP_PAGES = 4

const COLUMN_MARGIN = 8

/** down: from the top of the page, and across: from its middle, both at 100%. zoom: undefined when fitted. */
export interface Place { page: number; down: number; across: number; zoom?: number; columns: boolean; column: number }

interface Caret { page: number; index: number }
interface Match { page: number; start: number; end: number }

interface PageView {
  size: PageSize
  top: number
  element?: HTMLDivElement
  canvas?: HTMLCanvasElement
  /** The selection and what Find found. */
  overlay?: SVGSVGElement
  /** What the canvas shows; undrawn or outdated pages differ from the wanted key. */
  drawn?: string
  text?: PageText
}

export class Viewer {
  zoom = 1
  /** The page's width, or in column view the column's, follows the window. */
  fitting = true
  /** Two-column papers are read a column at a time. */
  columns = false
  matches: Match[] = []
  /** The match shown, or -1. */
  match = -1
  marks: Mark[] = []
  onChange = () => {}
  /** After a selection by mouse ends. */
  onSelected = () => {}
  onContext: (mark?: Mark) => void = () => {}
  /** This is the pane being used. */
  onUse = () => {}
  /** A click on a mark. Returns true when it's been dealt with. */
  onPress: (mark: Mark) => boolean = () => false

  private pages: PageView[] = []
  private anchor?: Caret
  private focus?: Caret
  private drawing = false
  private version = 0
  private document = 0
  private zoomTimer = 0
  private settled = true
  private column = 0
  private searches = 0

  private axisLock = new AxisLock()
  /** Its own, as a copy may be in another window. */
  private window: Window & typeof globalThis
  private observer: ResizeObserver

  constructor(private pdf: PdfClient, private scroller: HTMLElement, private container: HTMLElement) {
    this.window = scroller.ownerDocument.defaultView as Window & typeof globalThis
    scroller.addEventListener('scroll', () => this.update(), { passive: true })
    scroller.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return this.scrollStraight(e)   // a trackpad pinch arrives with ctrlKey set
      e.preventDefault()
      this.onUse()
      const pixels = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 30 : e.deltaY
      this.setZoom(this.zoom * Math.exp(-Math.max(-60, Math.min(60, pixels)) / 250), e.clientX, e.clientY)
    }, { passive: false })
    this.observer = new this.window.ResizeObserver(() => { if (this.fitting) void this.fit(); else this.layout() })
    this.observer.observe(scroller)
    // Not pointerdown: its click count (detail) is always 0.
    container.addEventListener('mousedown', (e) => this.mouseDown(e))
    container.addEventListener('pointermove', (e) => this.showComment(e))
    container.addEventListener('contextmenu', (e) => {
      if (this.pages.length) this.onContext(this.markAt(e))
    })
  }

  destroy() {
    this.observer.disconnect()
    this.window.clearTimeout(this.zoomTimer)
    this.document++
    this.searches++
    this.pages = []
    this.onChange = this.onSelected = this.onUse = () => {}
  }

  /** Where it is, to go on from there in another window. */
  get whereabouts(): Place {
    const { scrollTop, scrollLeft, scrollWidth } = this.scroller
    const page = Math.max(0, this.pages.findLastIndex((p) => p.top <= scrollTop + GAP))
    return {
      page, down: (scrollTop - (this.pages[page]?.top ?? 0)) / this.zoom, across: (scrollLeft + this.scroller.clientWidth / 2 - scrollWidth / 2) / this.zoom,
      zoom: this.fitting ? undefined : this.zoom, columns: this.columns, column: this.column,
    }
  }

  /** The document as it is in another pane. */
  async showAt(sizes: PageSize[], place: Place) {
    this.columns = place.columns
    await this.show(sizes, place.page)
    this.column = place.column
    if (place.zoom) this.setZoom(place.zoom)
    else if (place.column) await this.fit()
    const p = this.pages[place.page]
    if (!p) return
    this.scroller.scrollTop = p.top + place.down * this.zoom
    if (!this.columns || place.zoom) this.scroller.scrollLeft = place.across * this.zoom + this.scroller.scrollWidth / 2 - this.scroller.clientWidth / 2
    this.update()
  }

  /** Pages wider than the window would drift sideways with every wavering swipe. Otherwise the browser scrolls. */
  private scrollStraight(e: WheelEvent) {
    const { scroller } = this
    if (!e.cancelable || scroller.scrollWidth <= scroller.clientWidth) return
    const by = this.axisLock.move(e)
    if (!by) return
    e.preventDefault()
    scroller.scrollBy({ left: by.x, top: by.y, behavior: 'instant' })
  }

  get pageCount() { return this.pages.length }
  get hasSelection() { return this.selectedLines().length > 0 }

  /** The page across the middle of the window, from 0. */
  get currentPage() {
    const middle = this.scroller.scrollTop + this.scroller.clientHeight / 2
    return Math.max(0, this.pages.findLastIndex((p) => p.top <= middle))
  }

  async show(sizes: PageSize[], page = 0) {
    this.document++
    this.matches = []
    this.match = -1
    this.column = 0
    this.container.replaceChildren()
    this.pages = sizes.map((size) => ({ size, top: 0 }))
    this.anchor = this.focus = undefined
    this.marks = []
    this.layout()
    this.fitPage()
    this.scroller.scrollTop = Math.max(0, (this.pages[page]?.top ?? 0) - GAP)
    if (this.columns) await this.fit()
    await this.reloadMarks()
  }

  async reloadMarks() {
    const { document } = this
    const marks = await this.pdf.marks()
    if (document !== this.document) return
    this.marks = marks
    this.onChange()
  }

  /** Redraws the pages after their marks changed. */
  async marksChanged() {
    this.version++
    this.update()
    await this.reloadMarks()
  }

  // MARK: Layout and zoom

  /** Keeps what's at the top where it is. */
  async fit() {
    if (!this.pages.length || !this.scroller.clientWidth) return
    this.fitting = true
    if (this.columns) await this.fitColumn()
    else this.fitPage()
  }

  private fitPage() {
    const widest = Math.max(...this.pages.map((p) => p.size.width))
    const { left, top } = this.scroller.getBoundingClientRect()
    this.applyZoom((this.scroller.clientWidth - 2 * GAP) / (widest * POINT), left, top)
  }

  private async fitColumn() {
    const { document } = this
    const { left, top } = this.scroller.getBoundingClientRect()
    const index = Math.max(0, this.pages.findLastIndex((p) => p.top <= this.scroller.scrollTop + GAP))
    const p = this.pages[index]
    p.text ??= await this.pdf.text(index)
    if (document !== this.document || !this.columns || !this.fitting) return
    const columns = columnsOf(p.text, p.size)
    const column = columns[Math.min(this.column, columns.length - 1)]
    this.applyZoom(this.scroller.clientWidth / ((column.right - column.left + 2 * COLUMN_MARGIN) * POINT), left, top)
    this.scroller.scrollLeft = this.leftOf(p) + (column.left - COLUMN_MARGIN) * this.scale
  }

  setColumns(columns: boolean) {
    this.columns = columns
    this.column = 0
    void this.fit()
  }

  setZoom(zoom: number, x?: number, y?: number) {
    this.fitting = false
    this.applyZoom(zoom, x, y)
  }

  /** Zooms around a point in the window (its middle by default), which stays where it is. */
  private applyZoom(zoom: number, clientX?: number, clientY?: number) {
    zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom))
    const view = this.scroller.getBoundingClientRect()
    const x = clientX === undefined ? view.width / 2 : clientX - view.left
    const y = clientY === undefined ? view.height / 2 : clientY - view.top
    const { scrollTop, scrollLeft } = this.scroller
    const index = Math.max(0, this.pages.findLastIndex((p) => p.top <= scrollTop + y))
    const inPage = (scrollTop + y - this.pages[index].top) / this.zoom
    const fromMiddle = (scrollLeft + x - this.scroller.scrollWidth / 2) / this.zoom
    this.zoom = zoom
    // Pages are stretched while zooming and drawn sharply once it settles.
    this.settled = false
    this.window.clearTimeout(this.zoomTimer)
    this.zoomTimer = this.window.setTimeout(() => { this.settled = true; this.update() }, 120)
    this.layout()
    this.scroller.scrollTop = this.pages[index].top + inPage * zoom - y
    this.scroller.scrollLeft = fromMiddle * zoom + this.scroller.scrollWidth / 2 - x
    this.update()
  }

  private leftOf = (p: PageView) => (this.container.offsetWidth - p.size.width * this.scale) / 2

  /** How far down the document a mark is, on screen. */
  topOf = (mark: Mark) => (this.pages[mark.page]?.top ?? 0) + Math.min(...mark.rects.map((r) => r.top)) * this.scale

  /** Scrolls to a place on a page, unless it's comfortably in view already. */
  reveal(page: number, rect: Rect) {
    const { scroller, scale } = this
    const p = this.pages[page]
    const top = p.top + rect.top * scale
    const left = this.leftOf(p) + rect.left * scale
    if (top < scroller.scrollTop + 40 || p.top + rect.bottom * scale > scroller.scrollTop + scroller.clientHeight - 40) {
      scroller.scrollTop = top - Math.min(160, scroller.clientHeight / 4)
    }
    if (left < scroller.scrollLeft || this.leftOf(p) + rect.right * scale > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = left - 60
  }

  private get scale() { return this.zoom * POINT }

  private layout() {
    if (!this.pages.length || !this.scroller.clientWidth) return   // not showing
    let top = GAP
    for (const p of this.pages) {
      p.top = top
      top += p.size.height * this.scale + GAP
      this.place(p)
    }
    const widest = Math.max(...this.pages.map((p) => p.size.width)) * this.scale + 2 * GAP
    this.container.style.width = `${Math.max(widest, this.scroller.clientWidth)}px`
    this.container.style.height = `${top}px`
  }

  private place(p: PageView) {
    if (!p.element) return
    const width = p.size.width * this.scale
    Object.assign(p.element.style, {
      top: `${p.top}px`, left: `calc(50% - ${width / 2}px)`, width: `${width}px`, height: `${p.size.height * this.scale}px`,
    })
  }

  // MARK: Drawing

  private update() {
    const { scrollTop, clientHeight } = this.scroller
    const first = Math.max(0, this.pages.findLastIndex((p) => p.top <= scrollTop))
    const last = Math.max(first, this.pages.findLastIndex((p) => p.top < scrollTop + clientHeight))
    this.pages.forEach((p, i) => {
      const near = i >= first - KEEP_PAGES && i <= last + KEEP_PAGES
      if (near && !p.element) this.create(p, i)
      if (!near && p.element) {
        p.element.remove()
        p.element = p.canvas = p.overlay = p.drawn = undefined
      }
    })
    if (this.settled) this.drawNext(first, last)
    this.onChange()
  }

  private create(p: PageView, index: number) {
    p.element = this.window.document.createElement('div')
    p.element.className = 'page'
    p.element.dataset.page = String(index)
    p.canvas = this.window.document.createElement('canvas')
    p.overlay = this.window.document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    p.overlay.setAttribute('viewBox', `0 0 ${p.size.width} ${p.size.height}`)
    p.element.append(p.canvas, p.overlay)
    this.place(p)
    this.container.append(p.element)
    this.paint(index)
  }

  /** Draws one page at a time, visible ones first, so a fast scroll never builds up a queue. */
  private async drawNext(first: number, last: number) {
    if (this.drawing) return
    const order = [...range(first, last + 1), last + 1, first - 1, last + 2]
    const index = order.find((i) => this.pages[i] && this.pages[i].drawn !== this.wanted(this.pages[i]).key)
    if (index === undefined) return
    const p = this.pages[index]
    const { width, height, key } = this.wanted(p)
    this.drawing = true
    try {
      const { document } = this
      const pixels = await this.pdf.render(index, width, height)
      if (document === this.document && p.canvas) {
        p.canvas.width = width
        p.canvas.height = height
        p.canvas.getContext('2d')!.putImageData(new this.window.ImageData(pixels, width, height), 0, 0)
        p.drawn = key
      }
    } finally {
      this.drawing = false
    }
    if (this.settled) this.update()
  }

  private wanted({ size }: PageView) {
    const scale = Math.min(this.scale * this.window.devicePixelRatio, Math.sqrt(MAX_PIXELS / (size.width * size.height)))
    const width = Math.round(size.width * scale)
    const height = Math.round(size.height * scale)
    return { width, height, key: `${width}x${height}v${this.version}` }
  }

  // MARK: Find

  /** Starts at the first match on or after the page being read. Returns false when a newer search took over. */
  async search(query: string): Promise<boolean> {
    const search = ++this.searches
    const { document } = this
    const matches: Match[] = []
    if (query.trim()) for (const [page, p] of this.pages.entries()) {
      p.text ??= await this.pdf.text(page)
      if (search !== this.searches || document !== this.document) return false
      for (const [start, end] of findText(p.text, query)) matches.push({ page, start, end })
    }
    this.matches = matches
    const next = matches.findIndex((m) => m.page >= this.currentPage)
    this.showMatch(matches.length ? Math.max(0, next) : -1)
    return true
  }

  stepMatch(by: number) {
    const { length } = this.matches
    if (length) this.showMatch((this.match + by + length) % length)
  }

  private showMatch(index: number) {
    this.match = index
    this.paintAll()
    const m = this.matches[index]
    const [first] = m ? lineRects(this.pages[m.page].text!, m.start, m.end) : []
    if (first) this.reveal(m.page, first)
  }

  // MARK: Selection

  private pointAt(e: { clientX: number; clientY: number }) {
    const y = e.clientY - this.container.getBoundingClientRect().top
    const index = Math.max(0, this.pages.findLastIndex((p) => p.top <= y))
    const p = this.pages[index]
    if (!p.element) return undefined
    const box = p.element.getBoundingClientRect()
    return { index, p, x: (e.clientX - box.left) / this.scale, y: (e.clientY - box.top) / this.scale }
  }

  private async caret(e: { clientX: number; clientY: number }): Promise<Caret | undefined> {
    const at = this.pointAt(e)
    if (!at) return undefined
    at.p.text ??= await this.pdf.text(at.index)
    return { page: at.index, index: caretAt(at.p.text, at.x, at.y) }
  }

  private markAt(e: MouseEvent): Mark | undefined {
    const at = this.pointAt(e)
    return at && this.marks.find((m) => m.page === at.index
      && m.rects.some((r) => at.x >= r.left && at.x <= r.right && at.y >= r.top && at.y <= r.bottom))
  }

  private showComment(e: PointerEvent) {
    if (!this.pages.length) return
    this.container.title = this.markAt(e)?.comment ?? ''
  }

  private async mouseDown(e: MouseEvent) {
    if (e.button !== 0 || e.ctrlKey || !this.pages.length) return   // Control-click is a right-click on a Mac
    this.scroller.focus({ preventScroll: true })
    e.preventDefault()
    this.onUse()
    const pressed = this.markAt(e)
    if (pressed && this.onPress(pressed)) return
    const { document, scroller, window } = this
    const clicks = e.detail
    const start = { clientX: e.clientX, clientY: e.clientY }
    let latest = start
    let moved = false
    let released = false
    let scrollTimer = 0
    let anchor: Caret | undefined

    const extend = async () => {
      const focus = await this.caret(latest)
      if (!focus || !anchor || document !== this.document) return
      this.anchor = anchor
      this.focus = focus
      await this.loadTextBetween()
      this.paintAll()
    }
    const move = (m: PointerEvent) => {
      latest = { clientX: m.clientX, clientY: m.clientY }
      moved ||= Math.hypot(m.clientX - start.clientX, m.clientY - start.clientY) > 3
      if (moved) void extend()
    }
    let finish!: () => void
    const done = new Promise<void>((resolve) => { finish = resolve })
    const up = () => { released = true; finish() }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    // Dragging past the top or bottom edge keeps scrolling.
    const autoScroll = () => {
      if (released) return
      const { top, bottom } = scroller.getBoundingClientRect()
      const past = Math.min(0, latest.clientY - top) + Math.max(0, latest.clientY - bottom)
      if (moved && past) { scroller.scrollTop += past / 3; void extend() }
      scrollTimer = window.requestAnimationFrame(autoScroll)
    }
    scrollTimer = window.requestAnimationFrame(autoScroll)

    anchor = await this.caret(start)
    if (clicks === 1) this.clearSelection()
    await done
    window.cancelAnimationFrame(scrollTimer)
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', up)
    if (!anchor || document !== this.document) return
    if (moved) {
      await extend()
    } else if (clicks === 2) {
      const [from, to] = wordAt(this.pages[anchor.page].text!, anchor.index)
      this.anchor = { page: anchor.page, index: from }
      this.focus = { page: anchor.page, index: to }
      this.paintAll()
    } else {
      return
    }
    this.onSelected()
  }

  private ends(): [Caret, Caret] | undefined {
    if (!this.anchor || !this.focus) return undefined
    const forward = this.anchor.page - this.focus.page || this.anchor.index - this.focus.index
    return forward <= 0 ? [this.anchor, this.focus] : [this.focus, this.anchor]
  }

  private async loadTextBetween() {
    const ends = this.ends()
    if (!ends) return
    for (let i = ends[0].page; i <= ends[1].page; i++) this.pages[i].text ??= await this.pdf.text(i)
  }

  /** The selected characters start..<end on a page. */
  private selectedRange(page: number): [PageText, number, number] | undefined {
    const ends = this.ends()
    const text = this.pages[page].text
    if (!ends || !text || page < ends[0].page || page > ends[1].page) return undefined
    return [text, page === ends[0].page ? ends[0].index : 0, page === ends[1].page ? ends[1].index : text.chars.length]
  }

  selectedLines(): NewMark['lines'] {
    const ends = this.ends()
    if (!ends) return []
    return range(ends[0].page, ends[1].page + 1).flatMap((page) => {
      const selected = this.selectedRange(page)
      return selected ? lineRects(...selected).map((rect) => ({ page, rect })) : []
    })
  }

  selectedText(): string {
    const ends = this.ends()
    if (!ends) return ''
    return range(ends[0].page, ends[1].page + 1).map((page) => {
      const selected = this.selectedRange(page)
      return selected ? plainText(...selected) : ''
    }).join('\n')
  }

  clearSelection() {
    this.anchor = this.focus = undefined
    this.paintAll()
  }

  private paintAll() {
    this.pages.forEach((p, i) => { if (p.element) this.paint(i) })
    this.onChange()
  }

  private paint(index: number) {
    const p = this.pages[index]
    const boxes = (rects: Rect[], name: string) => rects.map((r) => {
      const rect = this.window.document.createElementNS('http://www.w3.org/2000/svg', 'rect')
      rect.setAttribute('class', name)
      rect.setAttribute('x', String(r.left))
      rect.setAttribute('y', String(r.top))
      rect.setAttribute('width', String(r.right - r.left))
      rect.setAttribute('height', String(r.bottom - r.top))
      return rect
    })
    const selected = this.selectedRange(index)
    p.overlay!.replaceChildren(
      ...this.matches.flatMap((m, i) => m.page === index ? boxes(lineRects(p.text!, m.start, m.end), i === this.match ? 'match current' : 'match') : []),
      ...(selected ? boxes(lineRects(...selected), 'selected') : []),
    )
  }
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from }, (_, i) => from + i)
}
