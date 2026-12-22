import type { WrappedPdfiumModule } from '@embedpdf/pdfium'
import { NOTES_PAGE } from '../core/notes'
import { plainText, textIn } from './selection'
import type { Mark, MarkKind, NewMark, PageSize, PageText, PdfAbout, Rect, RGB } from './types'

/** The package leaves the memory views out of its types. */
type Pdfium = WrappedPdfiumModule & { pdfium: { HEAPU8: Uint8Array<ArrayBuffer>; HEAPF32: Float32Array; HEAPF64: Float64Array } }

const SUBTYPE = { text: 1, highlight: 9, underline: 10, squiggly: 11, strikeout: 12, ink: 15 }
const KINDS: Record<number, MarkKind> = {
  [SUBTYPE.text]: 'note', [SUBTYPE.highlight]: 'highlight', [SUBTYPE.underline]: 'underline',
  [SUBTYPE.squiggly]: 'other', [SUBTYPE.strikeout]: 'other', [SUBTYPE.ink]: 'drawing',
}
const HIDDEN_FLAG = 2
const PRINT_FLAG = 4
const HIGHLIGHT_OPACITY = 0.55
const BLEND_NORMAL = 0
const BLEND_MULTIPLY = 1
const RENDER_ANNOTATIONS = 0x01
const RENDER_RGBA = 0x10
/** Shrinks pictures smoothly. */
const RENDER_SMOOTH = 0x400
const SAVE_WHOLE = 2
const ERROR_PASSWORD = 4

/** Page point = (a, b, c, d, e, f) applied to a display point. */
type Matrix = [number, number, number, number, number, number]

interface OpenPage { page: number; text: number; size: PageSize; toPage: Matrix; toDisplay: Matrix }

export class PdfEngine {
  private doc = 0
  private file = 0
  /** Form fields are drawn separately; publishers use them for logos and links. */
  private form = 0
  private formInfo = 0
  private pages = new Map<number, OpenPage>()
  private pageMarksCache = new Map<number, Mark[]>()
  /** Removed marks. They're only hidden, so undo brings them back exactly, and are left out when saving. */
  private removed = new Set<string>()

  private p: Pdfium

  constructor(module: WrappedPdfiumModule) {
    this.p = module as Pdfium
    this.p.PDFiumExt_Init()
  }

  open(bytes: Uint8Array): PageSize[] {
    this.close()
    const { p } = this
    this.file = p.pdfium.wasmExports.malloc(bytes.length)
    p.pdfium.HEAPU8.set(bytes, this.file)
    this.doc = p.FPDF_LoadMemDocument(this.file, bytes.length, '')
    if (!this.doc) {
      const error = p.FPDF_GetLastError()
      this.close()
      throw new Error(error === ERROR_PASSWORD ? 'Password-protected PDFs can’t be opened yet.' : 'This file isn’t a readable PDF.')
    }
    this.formInfo = p.PDFiumExt_OpenFormFillInfo()
    this.form = p.PDFiumExt_InitFormFillEnvironment(this.doc, this.formInfo)
    p.FPDF_SetFormFieldHighlightAlpha(this.form, 0)
    return this.scratch(8, (ptr) =>
      Array.from({ length: p.FPDF_GetPageCount(this.doc) }, (_, i) => {
        p.FPDF_GetPageSizeByIndexF(this.doc, i, ptr)
        const [width, height] = this.floats(ptr, 2)
        return { width, height }
      }))
  }

  /** Opens a PDF only to read what it says about itself. */
  about(bytes: Uint8Array): PdfAbout {
    const pages = this.open(bytes)
    const [title, author, subject, keywords, created] = ['Title', 'Author', 'Subject', 'Keywords', 'CreationDate'].map((key) =>
      this.utf16((ptr, size) => this.p.FPDF_GetMetaText(this.doc, key, ptr, size)))
    const text = pages.slice(0, 2).map((_, i) => { const page = this.text(i); return plainText(page, 0, page.chars.length) }).join('\n')
    this.close()
    return { title, author, subject, keywords, created, text }
  }

  close() {
    for (const o of this.pages.values()) this.closePage(o)
    this.pages.clear()
    this.pageMarksCache.clear()
    this.removed.clear()
    if (this.form) this.p.PDFiumExt_ExitFormFillEnvironment(this.form)
    if (this.formInfo) this.p.PDFiumExt_CloseFormFillInfo(this.formInfo)
    if (this.doc) this.p.FPDF_CloseDocument(this.doc)
    if (this.file) this.p.pdfium.wasmExports.free(this.file)
    this.doc = this.file = this.form = this.formInfo = 0
  }

  render(index: number, width: number, height: number): Uint8ClampedArray<ArrayBuffer> {
    const { p } = this
    const { page } = this.page(index)
    const bitmap = p.FPDFBitmap_Create(width, height, 0)
    p.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff)
    const flags = RENDER_ANNOTATIONS | RENDER_RGBA | RENDER_SMOOTH
    p.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, flags)
    p.FPDF_FFLDraw(this.form, bitmap, page, 0, 0, width, height, 0, flags)
    const buffer = p.FPDFBitmap_GetBuffer(bitmap)
    const pixels = new Uint8ClampedArray(p.pdfium.HEAPU8.slice(buffer, buffer + width * height * 4).buffer)
    p.FPDFBitmap_Destroy(bitmap)
    // The bitmap has no alpha channel, so its fourth byte is unused.
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255
    return pixels
  }

  text(index: number): PageText {
    const { p } = this
    const { text, toDisplay } = this.page(index)
    const count = Math.max(0, p.FPDFText_CountChars(text))
    const chars: string[] = []
    const boxes = new Float32Array(count * 4)
    this.scratch(16, (ptr) => {
      for (let i = 0; i < count; i++) {
        chars.push(String.fromCodePoint(p.FPDFText_GetUnicode(text, i)))
        if (!p.FPDFText_GetLooseCharBox(text, i, ptr)) continue
        const r = transform(toDisplay, this.readRect(ptr))
        boxes.set([r.left, r.top, r.right, r.bottom], i * 4)
      }
    })
    return { chars, boxes }
  }

  marks(): Mark[] {
    const count = this.p.FPDF_GetPageCount(this.doc)
    const result: Mark[] = []
    for (let i = 0; i < count; i++) {
      // Counting needs no page parsing, so papers with few marks load quickly.
      if (this.p.EPDFPage_GetAnnotCountRaw(this.doc, i) > 0) {
        let marks = this.pageMarksCache.get(i)
        if (!marks) this.pageMarksCache.set(i, marks = this.pageMarks(i))
        result.push(...marks)
      }
    }
    return result
  }

  private pageMarks(index: number): Mark[] {
    const { toDisplay } = this.page(index)
    const marks = new Map<string, Mark>()
    this.eachMarkAnnotation(index, (annot, subtype, group) => {
      const id = `${index}:${group}`
      if (this.removed.has(id)) return
      let mark = marks.get(id)
      if (!mark) marks.set(id, mark = { id, page: index, kind: KINDS[subtype], color: this.getColor(annot), quote: '', comment: '', rects: [] })
      mark.comment ||= this.getString(annot, 'Contents')
      this.scratch(16, (ptr) => {
        this.p.FPDFAnnot_GetRect(annot, ptr)
        mark.rects.push(transform(toDisplay, this.readRect(ptr)))
      })
    })
    const all = [...marks.values()]
    const quoted = all.filter((m) => m.kind !== 'note' && m.kind !== 'drawing')
    if (quoted.length) {
      const text = this.text(index)
      for (const m of quoted) m.quote = textIn(text, m.rects)
    }
    return all
  }

  /** Adds one annotation per line, named and laid out like the Mac app's (PDFMarkup.add). Returns its ids: one per page. */
  addMark(mark: NewMark): string[] {
    const { p } = this
    const group = 'wp-' + crypto.randomUUID().slice(0, 8)
    mark.lines.forEach(({ page: index, rect }, n) => {
      const { page, toPage } = this.page(index)
      const r = transform(toPage, rect)
      const [left, right, bottom, top] = [r.left, r.right, r.top, r.bottom]
      const annot = p.FPDFPage_CreateAnnot(page, SUBTYPE[mark.kind])
      this.scratch(32, (ptr) => {
        this.setFloats(ptr, [left, top, right, bottom])
        p.FPDFAnnot_SetRect(annot, ptr)
        this.setFloats(ptr, [left, top, right, top, left, bottom, right, bottom])
        p.FPDFAnnot_AppendAttachmentPoints(annot, ptr)
      })
      const [red, green, blue] = mark.color
      p.EPDFAnnot_SetColor(annot, 0, red, green, blue)
      if (mark.kind === 'highlight') p.EPDFAnnot_SetOpacity(annot, Math.round(HIGHLIGHT_OPACITY * 255))
      p.FPDFAnnot_SetFlags(annot, PRINT_FLAG)
      this.setString(annot, 'NM', `${group}-${n}`)
      this.setString(annot, 'T', 'Weekly Papers')
      this.setString(annot, 'M', pdfDate(new Date()))
      if (n === 0 && mark.comment) this.setString(annot, 'Contents', mark.comment)
      p.EPDFAnnot_GenerateAppearanceWithBlend(annot, mark.kind === 'highlight' ? BLEND_MULTIPLY : BLEND_NORMAL)
      p.FPDFPage_CloseAnnot(annot)
      this.pageMarksCache.delete(index)
    })
    return [...new Set(mark.lines.map((l) => `${l.page}:${group}`))]
  }

  setComment(id: string, comment: string) {
    const [index, group] = splitId(id)
    this.pageMarksCache.delete(index)
    let first = true
    this.eachMarkAnnotation(index, (annot, _, g) => {
      if (g !== group) return
      if (first || this.getString(annot, 'Contents')) this.setString(annot, 'Contents', first ? comment : '')
      first = false
    })
  }

  /** Takes marks away or puts them back. */
  setRemoved(ids: string[], removed: boolean) {
    for (const id of ids) {
      const [index, group] = splitId(id)
      this.pageMarksCache.delete(index)
      if (removed) this.removed.add(id)
      else this.removed.delete(id)
      this.eachMarkAnnotation(index, (annot, _, g) => {
        if (g !== group) return
        const flags = this.p.FPDFAnnot_GetFlags(annot)
        this.p.FPDFAnnot_SetFlags(annot, removed ? flags | HIDDEN_FLAG : flags & ~HIDDEN_FLAG)
      })
    }
  }

  /** Rewrites the whole file. PDFium's incremental save appends every object it has read, nearly doubling big papers. */
  save(): Uint8Array<ArrayBuffer> {
    const bytes = this.write(this.doc)
    return this.removed.size ? this.withoutRemoved(bytes) : bytes
  }

  /** The PDF with the pages of another at its end, in place of notes added there before. The open one doesn't change. bytes: undefined if there's nothing to do. */
  withNotes(notes?: Uint8Array): { bytes?: Uint8Array<ArrayBuffer>; removed: number; added: number } {
    const { p } = this
    const count = p.FPDF_GetPageCount(this.doc)
    let kept = count
    while (kept > 1 && this.text(kept - 1).chars.join('').replace(/\s+/g, ' ').includes(NOTES_PAGE)) kept--
    const removed = count - kept
    if (!removed && !notes) return { removed, added: 0 }
    return this.edited(this.save(), (copy) => {
      for (let i = count - 1; i >= kept; i--) p.FPDFPage_Delete(copy, i)
      if (!notes) return { bytes: this.write(copy), removed, added: 0 }
      return this.scratch(notes.length, (file) => {
        p.pdfium.HEAPU8.set(notes, file)
        const source = p.FPDF_LoadMemDocument(file, notes.length, '')
        if (!source) throw new Error('The notes couldn’t be made into pages.')
        try {
          const added = p.FPDF_GetPageCount(source)
          if (!p.FPDF_ImportPages(copy, source, '', kept)) throw new Error('The notes couldn’t be added to this PDF.')
          return { bytes: this.write(copy), removed, added }
        } finally {
          p.FPDF_CloseDocument(source)
        }
      })
    })
  }

  /** Deletes the removed marks from a copy, so the open document can still bring them back. */
  private withoutRemoved(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
    const { p } = this
    const doomed = new Map<number, number[]>()
    for (const index of new Set([...this.removed].map((id) => splitId(id)[0]))) {
      const list: number[] = []
      this.eachMarkAnnotation(index, (_annot, _subtype, group, i) => { if (this.removed.has(`${index}:${group}`)) list.unshift(i) })
      doomed.set(index, list)
    }
    return this.edited(bytes, (copy) => {
      for (const [index, list] of doomed) {
        const page = p.FPDF_LoadPage(copy, index)
        for (const i of list) p.FPDFPage_RemoveAnnot(page, i)
        p.FPDF_ClosePage(page)
      }
      return this.write(copy)
    })
  }

  /** Works on a copy, beside the open document. */
  private edited<T>(bytes: Uint8Array, edit: (copy: number) => T): T {
    const { p } = this
    return this.scratch(bytes.length, (file) => {
      p.pdfium.HEAPU8.set(bytes, file)
      const copy = p.FPDF_LoadMemDocument(file, bytes.length, '')
      if (!copy) throw new Error('The PDF couldn’t be written.')
      try { return edit(copy) } finally { p.FPDF_CloseDocument(copy) }
    })
  }

  private write(doc: number): Uint8Array<ArrayBuffer> {
    const { p } = this
    const writer = p.PDFiumExt_OpenFileWriter()
    try {
      if (!p.FPDF_SaveAsCopy(doc, writer, SAVE_WHOLE)) throw new Error('The PDF couldn’t be written.')
      const size = p.PDFiumExt_GetFileWriterSize(writer)
      return this.scratch(size, (ptr) => {
        p.PDFiumExt_GetFileWriterData(writer, ptr, size)
        return p.pdfium.HEAPU8.slice(ptr, ptr + size)
      })
    } finally {
      p.PDFiumExt_CloseFileWriter(writer)
    }
  }

  private eachMarkAnnotation(index: number, visit: (annot: number, subtype: number, group: string, i: number) => void) {
    const { p } = this
    const { page } = this.page(index)
    const count = p.FPDFPage_GetAnnotCount(page)
    for (let i = 0; i < count; i++) {
      const annot = p.FPDFPage_GetAnnot(page, i)
      const subtype = p.FPDFAnnot_GetSubtype(annot)
      if (subtype in KINDS) {
        const name = this.getString(annot, 'NM')
        visit(annot, subtype, name.startsWith('wp-') ? name.slice(0, name.lastIndexOf('-')) : `n${i}`, i)
      }
      p.FPDFPage_CloseAnnot(annot)
    }
  }

  private page(index: number): OpenPage {
    const cached = this.pages.get(index)
    if (cached) {
      this.pages.delete(index)
      this.pages.set(index, cached)
      return cached
    }
    const { p } = this
    const page = p.FPDF_LoadPage(this.doc, index)
    p.FORM_OnAfterLoadPage(page, this.form)
    const size = { width: p.FPDF_GetPageWidthF(page), height: p.FPDF_GetPageHeightF(page) }
    // PDFium accounts for rotation and crop boxes; three corners give the whole transform.
    const corner = (x: number, y: number) => this.scratch(16, (ptr) => {
      p.FPDF_DeviceToPage(page, 0, 0, 10000, 10000, 0, x, y, ptr, ptr + 8)
      return [p.pdfium.HEAPF64[ptr >> 3], p.pdfium.HEAPF64[(ptr >> 3) + 1]]
    })
    const [e, f] = corner(0, 0)
    const [ax, ay] = corner(10000, 0)
    const [bx, by] = corner(0, 10000)
    const toPage: Matrix = [(ax - e) / size.width, (ay - f) / size.width, (bx - e) / size.height, (by - f) / size.height, e, f]
    const opened = { page, text: p.FPDFText_LoadPage(page), size, toPage, toDisplay: invert(toPage) }
    this.pages.set(index, opened)
    if (this.pages.size > 12) {
      const [oldest, o] = this.pages.entries().next().value!
      this.closePage(o)
      this.pages.delete(oldest)
    }
    return opened
  }

  private closePage(o: OpenPage) {
    this.p.FORM_OnBeforeClosePage(o.page, this.form)
    this.p.FPDFText_ClosePage(o.text)
    this.p.FPDF_ClosePage(o.page)
  }

  private getColor(annot: number): RGB {
    return this.scratch(12, (ptr) => {
      const { p } = this
      if (!p.EPDFAnnot_GetColor(annot, 0, ptr, ptr + 4, ptr + 8)) return [255, 219, 51]
      return [0, 4, 8].map((i) => p.pdfium.HEAPU8[ptr + i]) as RGB
    })
  }

  private getString(annot: number, key: string): string {
    return this.utf16((ptr, size) => this.p.FPDFAnnot_GetStringValue(annot, key, ptr, size))
  }

  /** read fills the space it's given, and returns how many bytes the text takes. */
  private utf16(read: (ptr: number, size: number) => number): string {
    const size = read(0, 0)
    if (size <= 2) return ''
    return this.scratch(size, (ptr) => {
      read(ptr, size)
      return this.p.pdfium.UTF16ToString(ptr)
    })
  }

  private setString(annot: number, key: string, value: string) {
    const size = (value.length + 1) * 2
    this.scratch(size, (ptr) => {
      this.p.pdfium.stringToUTF16(value, ptr, size)
      this.p.FPDFAnnot_SetStringValue(annot, key, ptr)
    })
  }

  private scratch<T>(size: number, use: (ptr: number) => T): T {
    const ptr = this.p.pdfium.wasmExports.malloc(size)
    try { return use(ptr) } finally { this.p.pdfium.wasmExports.free(ptr) }
  }

  private floats(ptr: number, n: number) { return [...this.p.pdfium.HEAPF32.subarray(ptr >> 2, (ptr >> 2) + n)] }
  private setFloats(ptr: number, values: number[]) { this.p.pdfium.HEAPF32.set(values, ptr >> 2) }

  /** FS_RECTF: left, top, right, bottom. */
  private readRect(ptr: number): Rect {
    const [left, top, right, bottom] = this.floats(ptr, 4)
    return { left, top, right, bottom }
  }
}

function splitId(id: string): [number, string] {
  const i = id.indexOf(':')
  return [Number(id.slice(0, i)), id.slice(i + 1)]
}

function invert([a, b, c, d, e, f]: Matrix): Matrix {
  const k = a * d - b * c
  return [d / k, -b / k, -c / k, a / k, (c * f - d * e) / k, (b * e - a * f) / k]
}

/** The result's top is its smaller y, whichever way the y axis points. */
function transform([a, b, c, d, e, f]: Matrix, r: Rect): Rect {
  const x = [a * r.left + c * r.top + e, a * r.right + c * r.bottom + e]
  const y = [b * r.left + d * r.top + f, b * r.right + d * r.bottom + f]
  return { left: Math.min(...x), right: Math.max(...x), top: Math.min(...y), bottom: Math.max(...y) }
}

function pdfDate(d: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  const offset = -d.getTimezoneOffset()
  const zone = `${offset < 0 ? '-' : '+'}${two(Math.floor(Math.abs(offset) / 60))}'${two(Math.abs(offset) % 60)}'`
  return `D:${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}${zone}`
}
