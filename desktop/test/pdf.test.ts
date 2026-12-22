import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PdfEngine } from '../src/pdf/engine'
import { caretAt, columnsOf, findText, lineRects, plainText, wordAt } from '../src/pdf/selection'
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

describe('pages of notes', () => {
  const words = () => engine.text(engine.open(engine.save()).length - 1).chars.join('')

  it('are added, replaced and taken away, and marks on the paper stay', () => {
    engine.open(makePdf(undefined, 3))
    mark('highlight', 0, 5, 'mine')
    const first = engine.withNotes(makePdf('/MediaBox [0 0 300 500]', 2, ['Weekly Papers notes', 'old']))
    expect(first).toMatchObject({ removed: 0, added: 2 })
    expect(engine.open(first.bytes!)).toHaveLength(5)
    expect(engine.marks()).toMatchObject([{ comment: 'mine', page: 0 }])
    const second = engine.withNotes(makePdf(undefined, 1, ['Weekly Papers notes', 'new']))
    expect(second).toMatchObject({ removed: 2, added: 1 })
    expect(engine.open(second.bytes!)).toHaveLength(4)
    expect(words()).toContain('new')
    const third = engine.withNotes()
    expect(third).toMatchObject({ removed: 1, added: 0 })
    expect(engine.open(third.bytes!)).toHaveLength(3)
    expect(words()).toContain('Hello brave world')
    expect(engine.marks()).toMatchObject([{ comment: 'mine' }])
    expect(engine.withNotes()).toEqual({ removed: 0, added: 0 })
  })

  it('never take the first page away', () => {
    engine.open(makePdf(undefined, 2, ['Weekly Papers notes']))
    expect(engine.open(engine.withNotes().bytes!)).toHaveLength(1)
  })
})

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
    engine.setRemoved([underline.id], true)
    engine.open(engine.save())
    expect(engine.marks().map((m) => [m.kind, m.comment])).toEqual([['highlight', 'second']])
    engine.setRemoved([engine.marks()[0].id], true)
    engine.open(engine.save())
    expect(engine.marks()).toEqual([])
  })

  it('come back exactly after being removed, and are gone from the saved file', () => {
    engine.open(makePdf())
    mark('highlight', 0, 11, 'mine')
    engine.open(engine.save())
    const [first] = engine.marks()
    expect(first).toMatchObject({ quote: 'Hello brave', color: yellow })
    const before = engine.render(0, 400, 300)
    engine.setRemoved([first.id], true)
    expect(engine.marks()).toEqual([])
    expect(Buffer.from(engine.render(0, 400, 300)).equals(Buffer.from(before))).toBe(false)
    expect(Buffer.from(engine.save()).toString('latin1')).not.toContain('(wp-')
    engine.setRemoved([first.id], false)
    expect(engine.marks()).toEqual([first])
    expect(Buffer.from(engine.render(0, 400, 300)).equals(Buffer.from(before))).toBe(true)
    expect(Buffer.from(engine.save()).toString('latin1')).toContain('(wp-')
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

it('draws the buttons publishers use for logos', () => {
  const draws = '/Type /XObject /Subtype /Form /BBox [0 0 40 40]'
  const objects = ['<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] >> >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Annots [4 0 R] >>',
    '<< /Type /Annot /Subtype /Widget /FT /Btn /Ff 65536 /T (logo) /F 4 /Rect [30 30 70 70] /P 3 0 R /AP << /N 5 0 R >> >>',
    `<< ${draws} /Length 24 >>\nstream\n1 0 0 rg 0 0 40 40 re f \nendstream`]
  engine.open(new TextEncoder().encode(`%PDF-1.7\n${objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join('')}trailer\n<< /Root 1 0 R >>\n%%EOF\n`))
  const pixels = engine.render(0, 100, 100)
  expect(Array.from(pixels.slice((50 * 100 + 50) * 4, (50 * 100 + 50) * 4 + 3))).toEqual([255, 0, 0])
  engine.save()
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

/** Characters 6 points wide in lines, at the given places. */
function layOut(lines: { x: number; y: number; text: string }[]) {
  const chars: string[] = []
  const boxes: number[] = []
  for (const { x, y, text } of lines) {
    ;[...text].forEach((c, i) => { chars.push(c); boxes.push(x + i * 6, y, x + i * 6 + 6, y + 10) })
    chars.push('\r', '\n')
    boxes.push(0, 0, 0, 0, 0, 0, 0, 0)
  }
  return { chars, boxes: new Float32Array(boxes) }
}

describe('find', () => {
  const text = layOut([{ x: 0, y: 0, text: 'Café mito\uFFFE' }, { x: 0, y: 12, text: 'chondria (Boltz-1)' }])
  const found = (query: string) => findText(text, query).map(([a, b]) => plainText(text, a, b))
  it('ignores case, accents and line breaks', () => {
    expect(found('cafe MITOCHONDRIA')).toEqual(['Café mitochondria'])
    expect(found('mitochondria  (boltz')).toEqual(['mitochondria (Boltz'])
    expect(found('mito-chondria')).toEqual(['mitochondria'])
    expect(found('boltz-1)')).toEqual(['Boltz-1)'])
  })
  it('finds nothing for blanks and treats symbols as text', () => {
    expect(found('  ')).toEqual([])
    expect(found('.')).toEqual([])
  })
})

it('finds two columns under a wide heading', () => {
  const rows = Array.from({ length: 10 }, (_, i) => 60 + i * 14)
  const text = layOut([{ x: 40, y: 20, text: 'x'.repeat(85) }, ...[40, 310].flatMap((x) => rows.map((y) => ({ x, y, text: 'x'.repeat(40) })))])
  const columns = columnsOf(text, { width: 600, height: 800 })
  expect(columns).toHaveLength(2)
  expect(columns[0].right).toBeLessThan(columns[1].left)
  expect(columnsOf(layOut(rows.map((y) => ({ x: 40, y, text: 'x'.repeat(80) }))), { width: 600, height: 800 })).toHaveLength(1)
})

const samples = new URL('../sample/Papers/', import.meta.url)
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

  it('adding a mark keeps the other marks, the pages and the size', () => {
    const original = open('Wohlwend')
    const before = engine.marks()
    const pages = [1, 2, 3].map((i) => engine.render(i, 600, 800))
    mark('highlight', 100, 400, 'from the test')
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
