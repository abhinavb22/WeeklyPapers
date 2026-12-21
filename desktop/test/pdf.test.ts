import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PdfEngine } from '../src/pdf/engine'
import { caretAt, lineRects, plainText, wordAt } from '../src/pdf/selection'
import type { RGB } from '../src/pdf/types'
import { newEngine } from './fixture'
import { makePdf } from './makePdf'

const yellow: RGB = [255, 219, 51]
let engine: PdfEngine
beforeAll(async () => { engine = await newEngine() })

function mark(kind: 'highlight' | 'underline', start: number, end: number, comment = '') {
  const lines = lineRects(engine.text(0), start, end).map((rect) => ({ page: 0, rect }))
  engine.addMark({ kind, color: yellow, comment, lines })
  return lines
}

describe('markups', () => {
  it('survive saving and reopening', () => {
    engine.open(makePdf())
    const lines = mark('highlight', 6, 30, 'Ünïcode — 重要 🧬')
    expect(lines).toHaveLength(2)
    engine.open(engine.save())
    const [m] = engine.marks()
    expect(engine.marks()).toHaveLength(1)
    expect(m).toMatchObject({ kind: 'highlight', comment: 'Ünïcode — 重要 🧬', page: 0 })
    expect(m.rects).toHaveLength(2)
    m.rects.forEach((r, i) => expect(r.left).toBeCloseTo(lines[i].rect.left, 2))
  })

  it('can be edited and removed after reopening', () => {
    engine.open(makePdf())
    mark('highlight', 0, 30, 'first')
    mark('underline', 0, 5)
    engine.open(engine.save())
    const [highlight, underline] = engine.marks()
    engine.setComment(highlight.id, 'second')
    engine.removeMark(underline.id)
    engine.open(engine.save())
    expect(engine.marks().map((m) => [m.kind, m.comment])).toEqual([['highlight', 'second']])
    engine.removeMark(engine.marks()[0].id)
    engine.open(engine.save())
    expect(engine.marks()).toEqual([])
  })

  it.each([0, 90, 180, 270])('land on the text when the page is rotated by %i and cropped', (rotate) => {
    engine.open(makePdf(`/MediaBox [0 0 400 300] /CropBox [20 30 380 290] /Rotate ${rotate}`))
    const rects = mark('highlight', 0, 5).map((l) => l.rect)
    const { width, height } = engine.open(engine.save())[0]
    expect([width, height]).toEqual(rotate % 180 ? [260, 360] : [360, 260])
    const pixels = engine.render(0, width, height)
    // The highlight must cover its own rectangles and nothing outside it.
    let inside = 0
    let outside = 0
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (pixels[i] - pixels[i + 2] < 60) continue
      if (rects.some((r) => x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 1)) inside++
      else outside++
    }
    expect(inside).toBeGreaterThan(0.6 * rects.reduce((sum, r) => sum + (r.right - r.left) * (r.bottom - r.top), 0))
    expect(outside).toBe(0)
  })
})

describe('selection', () => {
  it('finds carets, words and text', () => {
    engine.open(makePdf())
    const text = engine.text(0)
    expect(plainText(text, 0, 17)).toBe('Hello brave world')
    const [first] = lineRects(text, 0, 5)
    const y = (first.top + first.bottom) / 2
    expect(caretAt(text, first.left - 30, y)).toBe(0)
    expect(caretAt(text, 399, y)).toBe(17)
    expect(wordAt(text, 8)).toEqual([6, 11])
  })
})

const samples = new URL('../sample/WeeklyPapers/Papers/', import.meta.url)
describe.skipIf(!existsSync(samples))('sample papers', () => {
  const open = (prefix: string) => {
    const file = readdirSync(samples).find((f) => f.startsWith(prefix))!
    const bytes = new Uint8Array(readFileSync(new URL(encodeURIComponent(file), samples)))
    engine.open(bytes)
    return bytes
  }

  it('reads marks made by the Mac app as one group', () => {
    open('Wohlwend')
    const marks = engine.marks()
    expect(marks.map((m) => [m.kind, m.rects.length])).toEqual([['highlight', 8]])
  })

  it.each(['Wohlwend', 'Cluntun', 'Arnold', 'Abramson'])('%s: adding a mark keeps the other marks, the pages and the size', (prefix) => {
    const original = open(prefix)
    const before = engine.marks()
    const pages = [1, 2, 3].map((i) => engine.render(i, 600, 800))
    mark('highlight', 100, 400, 'from Linux')
    let saved = engine.save()
    engine.open(saved)
    saved = engine.save()
    expect(saved.length).toBeLessThan(original.length * 1.02)
    engine.open(saved)
    const after = engine.marks()
    expect(after).toHaveLength(before.length + 1)
    for (const m of before) expect(after).toContainEqual(m)
    pages.forEach((p, i) => expect(Buffer.from(p.buffer).equals(Buffer.from(engine.render(i + 1, 600, 800).buffer))).toBe(true))
  }, 20000)
})
