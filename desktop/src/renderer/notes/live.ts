// The Live editor: Markdown styled as you type, with markers hidden except on the line you're on.
// Ported from MarkdownStyler in App/Views/NotesEditor.swift.
import { StateField, type EditorState, type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { cellsOf, imageIn, inlinesOf, shownProperties, tableLength, wikiName } from '../../core/notes'
import { element, picture, properties, table } from './markdown'

/** Something drawn in place of text. Clicking it puts the cursor there, which shows the text. */
class Drawn extends WidgetType {
  constructor(private key: string, private draw: (view: EditorView) => HTMLElement) { super() }
  override eq(other: Drawn) { return other.key === this.key }
  override toDOM(view: EditorView) { return this.draw(view) }
  override ignoreEvent() { return false }
}

class TaskBox extends WidgetType {
  constructor(private done: boolean) { super() }
  override eq(other: TaskBox) { return other.done === this.done }
  override toDOM(view: EditorView) {
    const box = element('input', 'task')
    box.type = 'checkbox'
    box.checked = this.done
    box.setAttribute('aria-label', 'Done')
    box.onmousedown = (e) => e.preventDefault()   // the cursor stays where it is
    box.onclick = () => {
      const at = view.state.doc.lineAt(view.posAtDOM(box))
      const mark = /\[[ xX]\]/.exec(at.text)
      if (mark) view.dispatch({ changes: { from: at.from + mark.index + 1, to: at.from + mark.index + 2, insert: this.done ? ' ' : 'x' }, userEvent: 'input' })
    }
    return box
  }
}

const hidden = Decoration.replace({})
const styled = (name: string) => Decoration.mark({ class: name })
const lineOf = (name: string) => Decoration.line({ class: name })
const FOLDED = ['authors', 'url', 'pdf', 'aliases', 'cssclasses']

function decorate(state: EditorState): DecorationSet {
  const { doc } = state
  const lines = doc.toString().split('\n')
  const found: Range<Decoration>[] = []
  const active = (from: number, to: number) => state.selection.ranges.some((r) => r.from <= to && r.to >= from)
  /** Draws something over whole lines, unless the cursor is in them. Returns whether it did. */
  const cover = (first: number, count: number, key: string, draw: (view: EditorView) => HTMLElement) => {
    const from = doc.line(first + 1).from, to = doc.line(first + count).to
    if (active(from, to)) return false
    found.push(Decoration.replace({ widget: new Drawn(key, draw), block: true }).range(from, to))
    return true
  }
  const styleLines = (first: number, count: number, name: string) => {
    for (let i = first; i < first + count; i++) found.push(lineOf(name).range(doc.line(i + 1).from))
  }

  let i = 0
  const end = lines[0].trim() === '---' ? lines.findIndex((l, k) => k > 0 && l.trim() === '---') : -1
  if (end > 0) {
    const pairs = shownProperties(lines.slice(1, end)).filter(([key]) => !FOLDED.includes(key))
    if (!cover(0, end + 1, `properties ${JSON.stringify(pairs)}`, () => properties(pairs))) styleLines(0, end + 1, 'yaml')
    i = end + 1
  }

  for (; i < lines.length; i++) {
    const text = lines[i], { from, to } = doc.line(i + 1)
    if (text.trim().startsWith('```')) {
      const close = lines.findIndex((l, k) => k > i && l.trim().startsWith('```'))
      const count = (close < 0 ? lines.length : close + 1) - i
      styleLines(i, count, 'codeline')
      i += count - 1
      continue
    }
    const image = imageIn(text)
    if (image) {
      if (!cover(i, 1, `picture ${text}`, (view) => picture(image.target, image.width, () => view.requestMeasure()))) styleLines(i, 1, 'accent')
      continue
    }
    const rows = tableLength(lines, i)
    if (rows) {
      const cells = lines.slice(i, i + rows).filter((_, k) => k !== 1).map(cellsOf)
      if (!cover(i, rows, `table ${JSON.stringify(cells)}`, () => table(cells))) styleLines(i, rows, 'tableline')
      i += rows - 1
      continue
    }
    const here = active(from, to)
    const marker = (a: number, b: number) => { if (b > a) found.push((here ? styled('faint') : hidden).range(from + a, from + b)) }

    const heading = /^(#{1,6})[ \t]+/.exec(text)
    const item = /^([ \t]*)([-*+]|\d+[.)])([ \t]+)(\[[ xX]\][ \t]+)?/.exec(text)
    if (heading) {
      found.push(lineOf(`h${heading[1].length}`).range(from))
      marker(0, heading[0].length)
    } else if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(text)) {
      if (here) styleLines(i, 1, 'faint')
      else found.push(lineOf('rule').range(from), hidden.range(from, to))
      continue
    } else if (text.startsWith('>')) {
      found.push(lineOf('quote').range(from))
      marker(0, /^>[ \t]?/.exec(text)![0].length)
    } else if (item) {
      const [all, space, bullet, , task] = item
      const start = from + space.length
      found.push(lineOf('listline').range(from))
      if (task && !here) {
        const done = !task.startsWith('[ ]')
        found.push(Decoration.replace({ widget: new TaskBox(done) }).range(start, from + all.length))
        if (done && to > from + all.length) found.push(styled('strike').range(from + all.length, to))
      } else if (!here && /[-*+]/.test(bullet)) {
        found.push(Decoration.replace({ widget: new Drawn('•', () => element('span', 'marker', '•')) }).range(start, start + 1))
      } else found.push(styled('marker').range(start, start + bullet.length))
    }

    for (const n of inlinesOf(text)) {
      marker(n.from, n.innerFrom)
      marker(n.innerTo, n.to)
      const inner = text.slice(n.innerFrom, n.innerTo)
      let start = n.innerFrom
      if (n.kind === 'wiki' && !here && inner.endsWith(wikiName(inner))) {
        start = n.innerTo - wikiName(inner).length
        marker(n.innerFrom, start)
      }
      found.push((n.href ? Decoration.mark({ class: n.kind, attributes: { 'data-href': n.href, title: `${n.href}\n⌘ or Ctrl-click to open` } }) : styled(n.kind)).range(from + start, from + n.innerTo))
    }
  }
  return Decoration.set(found, true)
}

export const live: Extension = StateField.define<DecorationSet>({
  create: decorate,
  update: (drawn, tr) => tr.docChanged || tr.selection ? decorate(tr.state) : drawn,
  provide: (field) => EditorView.decorations.from(field),
})
