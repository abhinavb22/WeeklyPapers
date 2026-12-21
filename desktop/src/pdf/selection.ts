import type { PageText, Rect } from './types'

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
