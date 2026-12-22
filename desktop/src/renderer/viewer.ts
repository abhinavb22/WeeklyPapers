import type { PdfClient } from '../pdf/client'
import { caretAt, lineRects, plainText, wordAt } from '../pdf/selection'
import type { Mark, NewMark, PageSize, PageText, Rect } from '../pdf/types'

const GAP = 12
const MIN_ZOOM = 0.25
const MAX_ZOOM = 6
/** Screen pixels per PDF point at 100%. */
const POINT = 96 / 72
const MAX_PIXELS = 16e6
const KEEP_PAGES = 4

interface Caret { page: number; index: number }

interface PageView {
  size: PageSize
  top: number
  element?: HTMLDivElement
  canvas?: HTMLCanvasElement
  selection?: SVGSVGElement
  /** What the canvas shows; undrawn or outdated pages differ from the wanted key. */
  drawn?: string
  text?: PageText
}

export class Viewer {
  zoom = 1
  fitting = true
  marks: Mark[] = []
  onChange = () => {}
  /** After a selection by mouse ends. */
  onSelected = () => {}
  onMarkMenu: (mark: Mark) => void = () => {}

  private pages: PageView[] = []
  private anchor?: Caret
  private focus?: Caret
  private drawing = false
  private version = 0
  private document = 0
  private zoomTimer = 0
  private settled = true

  constructor(private pdf: PdfClient, private scroller: HTMLElement, private container: HTMLElement) {
    scroller.addEventListener('scroll', () => this.update(), { passive: true })
    scroller.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return   // a trackpad pinch arrives with ctrlKey set
      e.preventDefault()
      const pixels = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 30 : e.deltaY
      this.setZoom(this.zoom * Math.exp(-Math.max(-60, Math.min(60, pixels)) / 250), e.clientX, e.clientY)
    }, { passive: false })
    new ResizeObserver(() => { if (this.fitting) this.fit(); else this.layout() }).observe(scroller)
    // Not pointerdown: its click count (detail) is always 0.
    container.addEventListener('mousedown', (e) => this.mouseDown(e))
    container.addEventListener('pointermove', (e) => this.showComment(e))
    container.addEventListener('contextmenu', (e) => {
      const mark = this.markAt(e)
      if (mark) this.onMarkMenu(mark)
    })
  }

  get pageCount() { return this.pages.length }
  get hasSelection() { return this.selectedLines().length > 0 }

  /** The page across the middle of the window, from 0. */
  get currentPage() {
    const middle = this.scroller.scrollTop + this.scroller.clientHeight / 2
    return Math.max(0, this.pages.findLastIndex((p) => p.top <= middle))
  }

  async show(sizes: PageSize[]) {
    this.document++
    this.container.replaceChildren()
    this.pages = sizes.map((size) => ({ size, top: 0 }))
    this.anchor = this.focus = undefined
    this.marks = []
    this.layout()
    this.fit()
    this.scroller.scrollTop = 0
    await this.reloadMarks()
  }

  async reloadMarks() {
    const { document } = this
    const marks = await this.pdf.marks()
    if (document === this.document) this.marks = marks
  }

  /** Redraws the pages after their marks changed. */
  async marksChanged() {
    this.version++
    this.update()
    await this.reloadMarks()
  }

  // MARK: Layout and zoom

  fit() {
    if (!this.pages.length) return
    this.fitting = true
    const widest = Math.max(...this.pages.map((p) => p.size.width))
    this.applyZoom((this.scroller.clientWidth - 2 * GAP) / (widest * POINT))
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
    clearTimeout(this.zoomTimer)
    this.zoomTimer = window.setTimeout(() => { this.settled = true; this.update() }, 120)
    this.layout()
    this.scroller.scrollTop = this.pages[index].top + inPage * zoom - y
    this.scroller.scrollLeft = fromMiddle * zoom + this.scroller.scrollWidth / 2 - x
    this.update()
  }

  private get scale() { return this.zoom * POINT }

  private layout() {
    if (!this.pages.length) return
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
        p.element = p.canvas = p.selection = p.drawn = undefined
      }
    })
    if (this.settled) this.drawNext(first, last)
    this.onChange()
  }

  private create(p: PageView, index: number) {
    p.element = document.createElement('div')
    p.element.className = 'page'
    p.element.dataset.page = String(index)
    p.canvas = document.createElement('canvas')
    p.selection = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    p.selection.setAttribute('viewBox', `0 0 ${p.size.width} ${p.size.height}`)
    p.element.append(p.canvas, p.selection)
    this.place(p)
    this.container.append(p.element)
    this.paintSelection(index)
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
        p.canvas.getContext('2d')!.putImageData(new ImageData(pixels, width, height), 0, 0)
        p.drawn = key
      }
    } finally {
      this.drawing = false
    }
    if (this.settled) this.update()
  }

  private wanted({ size }: PageView) {
    const scale = Math.min(this.scale * devicePixelRatio, Math.sqrt(MAX_PIXELS / (size.width * size.height)))
    const width = Math.round(size.width * scale)
    const height = Math.round(size.height * scale)
    return { width, height, key: `${width}x${height}v${this.version}` }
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
    const { document, scroller } = this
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
      this.paintSelections()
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
      scrollTimer = requestAnimationFrame(autoScroll)
    }
    scrollTimer = requestAnimationFrame(autoScroll)

    anchor = await this.caret(start)
    if (clicks === 1) this.clearSelection()
    await done
    cancelAnimationFrame(scrollTimer)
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
      this.paintSelections()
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
    this.paintSelections()
  }

  private paintSelections() {
    this.pages.forEach((p, i) => { if (p.element) this.paintSelection(i) })
    this.onChange()
  }

  private paintSelection(index: number) {
    const selected = this.selectedRange(index)
    const rects: Rect[] = selected ? lineRects(...selected) : []
    this.pages[index].selection!.replaceChildren(...rects.map((r) => {
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
      rect.setAttribute('x', String(r.left))
      rect.setAttribute('y', String(r.top))
      rect.setAttribute('width', String(r.right - r.left))
      rect.setAttribute('height', String(r.bottom - r.top))
      return rect
    }))
  }
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from }, (_, i) => from + i)
}
