import type { PageSize, PageText, Rect } from './types'

/** The caret position (0…count) nearest a point: before or after the closest character. */
export function caretAt(text: PageText, x: number, y: number): number {
  const { boxes } = text
  let best = -1
  let bestDistance = Infinity
  for (let i = 0; i < boxes.length / 4; i++) {
    const [l, t, r, b] = boxes.subarray(i * 4, i * 4 + 4)
    if (r <= l || b <= t) continue
    const dx = Math.max(l - x, 0, x - r)
    const dy = Math.max(t - y, 0, y - b)
    // Being on the right line matters more than being near a character on another one.
    const distance = dx * dx + dy * dy * 16
    if (distance < bestDistance) { bestDistance = distance; best = i }
  }
  if (best < 0) return 0
  return x > (boxes[best * 4] + boxes[best * 4 + 2]) / 2 ? best + 1 : best
}

/** One rectangle per line of the characters start..<end. */
export function lineRects(text: PageText, start: number, end: number): Rect[] {
  const lines: Rect[] = []
  let line: Rect | undefined
  for (let i = start; i < end; i++) {
    const [left, top, right, bottom] = text.boxes.subarray(i * 4, i * 4 + 4)
    if (right <= left || bottom <= top || !text.chars[i].trim()) continue
    const height = bottom - top
    const overlap = line ? Math.min(bottom, line.bottom) - Math.max(top, line.top) : 0
    const sameLine = line && overlap > 0.4 * Math.min(height, line.bottom - line.top)
      && left > line.right - height && left < line.right + 4 * height
    if (line && sameLine) {
      line.left = Math.min(line.left, left)
      line.right = Math.max(line.right, right)
      line.top = Math.min(line.top, top)
      line.bottom = Math.max(line.bottom, bottom)
    } else {
      lines.push(line = { left, top, right, bottom })
    }
  }
  return lines
}

export function wordAt(text: PageText, caret: number): [number, number] {
  const isWord = (i: number) => /[\p{L}\p{N}\p{M}'’-]/u.test(text.chars[i] ?? '')
  let start = caret
  let end = caret
  while (isWord(start - 1)) start--
  while (isWord(end)) end++
  return [start, end]
}

/** PDFium marks a line-end hyphen with U+FFFE or U+0002; the word is joined back together. */
export function plainText(text: PageText, start: number, end: number): string {
  // oxlint-disable-next-line no-control-regex
  return text.chars.slice(start, end).join('').replace(/[\uFFFE\u0002][\r\n]*/g, '').replace(/\0/g, '')
}

/** The text whose characters lie inside the rectangles, on one line. */
export function textIn(text: PageText, rects: Rect[]): string {
  const { boxes } = text
  return rects.map((rect) => {
    let start = -1
    let end = -1
    for (let i = 0; i < text.chars.length; i++) {
      const [l, t, r, b] = boxes.subarray(i * 4, i * 4 + 4)
      if (r <= l || b <= t) continue
      const x = (l + r) / 2
      const y = (t + b) / 2
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue
      if (start < 0) start = i
      end = i + 1
    }
    return start < 0 ? '' : plainText(text, start, end)
  }).join(' ').replace(/\s+/g, ' ').trim()
}

// oxlint-disable-next-line no-control-regex
const BROKEN_HYPHEN = /[\uFFFE\u0002]/   // see plainText

/** Every place the words appear, as [start, end) characters. Case, accents and line breaks don't matter. */
export function findText(text: PageText, query: string): [number, number][] {
  const words = query.trim()
  if (!words) return []
  let page = ''
  /** The character each position in `page` came from. */
  const origin: number[] = []
  let afterHyphen = false
  text.chars.forEach((c, i) => {
    if (c === '\0' || (afterHyphen && /[\r\n]/.test(c))) return
    afterHyphen = BROKEN_HYPHEN.test(c)
    const folded = afterHyphen ? '\u0002' : fold(c)
    page += folded
    for (let k = 0; k < folded.length; k++) origin.push(i)
  })
  const pattern = fold(words).split(/(\s+)/).map((part) => /^\s/.test(part) ? '\\s+' : [...part].map((c) =>
    /[-\u2010\u2011]/.test(c) ? '[-\u2010\u2011\u0002]' : c.replace(/[\\^$.*+?()[\]{}|/]/, '\\$&')).join('\u0002?')).join('')
  return [...page.matchAll(new RegExp(pattern, 'gu'))].map((m) => [origin[m.index], origin[m.index + m[0].length - 1] + 1])
}

const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

/** The text columns of a page, left to right. Ported from MarkupPDFView.columns. */
export function columnsOf(text: PageText, size: PageSize): Rect[] {
  const page = { left: size.width * 0.06, right: size.width * 0.94, top: size.height * 0.04, bottom: size.height * 0.96 }
  const width = (r: Rect) => r.right - r.left
  const lines = lineRects(text, 0, text.chars.length).filter((r) => width(r) > 4 && r.bottom - r.top > 2 && r.bottom - r.top < 40)
  if (lines.length < 6) return [page]
  const content = lines.reduce((a, b) => ({
    left: Math.min(a.left, b.left), right: Math.max(a.right, b.right), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom),
  }))
  // Headings and captions that span columns would fill the gutters: positions almost no line crosses.
  const narrow = lines.filter((r) => width(r) < width(content) * 0.6)
  const step = 2
  const bins = Math.max(Math.floor(width(content) / step), 1)
  const cover = Array<number>(bins).fill(0)
  for (const r of narrow) {
    const last = Math.min(Math.floor((r.right - content.left) / step), bins - 1)
    for (let k = Math.floor((r.left - content.left) / step); k <= last; k++) cover[k]++
  }
  const limit = Math.max(1, Math.floor(narrow.length / 10))   // a few figure labels may cross a gutter
  const columns: Rect[] = []
  let start = -1
  for (let k = 0; k <= bins; k++) {
    const filled = k < bins && cover[k] > limit
    if (filled && start < 0) start = k
    if (filled || start < 0) continue
    const column = { ...content, left: content.left + start * step, right: content.left + k * step }
    if (width(column) >= width(content) * 0.15) columns.push(column)
    start = -1
  }
  return narrow.length >= 5 && columns.length >= 2 && columns.length <= 4 ? columns : [content]
}
