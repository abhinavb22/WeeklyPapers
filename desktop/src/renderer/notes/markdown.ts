// Shows Markdown as the page: the Reading view, and the pictures, tables and properties in the Live editor.
import { blocksOf, inlinesOf, wikiName, type Block } from '../../core/notes'
import editorCss from './editor.css?inline'
import css from './markdown.css?inline'

const sheets = new WeakMap<Document, CSSStyleSheet>()
function sheet(page: Document, text: string) {
  const styles = new page.defaultView!.CSSStyleSheet()
  styles.replaceSync(text)
  return styles
}
/** The editor has a style scope of its own; in the page only the Reading view gets these. Every window needs its own. */
export function editorStyles(page: Document): CSSStyleSheet {
  let styles = sheets.get(page)
  if (!styles) {
    sheets.set(page, styles = sheet(page, css + editorCss))
    page.adoptedStyleSheets = [...page.adoptedStyleSheets, sheet(page, `.reading { ${css} }`)]
  }
  return styles
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (className) e.className = className
  e.append(...children)
  return e
}

/** Bold, links and so on, without their markers. */
export function inline(text: string): DocumentFragment {
  const out = document.createDocumentFragment()
  let at = 0
  for (const i of inlinesOf(text)) {
    if (i.from < at) continue   // inside the one before, which handles it
    out.append(text.slice(at, i.from))
    const inner = text.slice(i.innerFrom, i.innerTo)
    const e = element('span', i.kind, i.kind === 'code' ? inner : i.kind === 'wiki' ? wikiName(inner) : inline(inner))
    if (i.href) { e.dataset.href = i.href; e.title = i.href }
    out.append(e)
    at = i.to
  }
  out.append(text.slice(at))
  return out
}

/** resized: called when the picture has its size. */
export function picture(target: string, width?: number, resized = () => {}): HTMLElement {
  const image = element('img')
  let path = target
  try { path = decodeURIComponent(target) } catch { /* a plain % in the name */ }
  image.alt = target
  image.src = `app://weeklypapers/note-picture/${encodeURIComponent(path)}`
  const box = element('div', 'picture', image)
  image.onload = () => {
    // Screenshots are taken at the screen's sharpness.
    image.style.width = `${Math.min(width ?? Infinity, image.naturalWidth / devicePixelRatio)}px`
    resized()
  }
  image.onerror = () => { box.replaceChildren(element('span', 'faint', `Picture not found: ${target}`)); resized() }
  return box
}

export function table(rows: string[][]): HTMLElement {
  const columns = Math.max(...rows.map((r) => r.length))
  const row = (cells: string[], tag: 'th' | 'td') => element('tr', '', ...Array.from({ length: columns }, (_, i) => element(tag, '', inline(cells[i] ?? ''))))
  return element('div', 'table', element('table', '', element('thead', '', row(rows[0], 'th')), element('tbody', '', ...rows.slice(1).map((r) => row(r, 'td')))))
}

export const properties = (pairs: [string, string][]) =>
  element('dl', 'properties', ...pairs.flatMap(([key, value]) => [element('dt', '', key), element('dd', '', inline(value))]))

export function block(b: Block): HTMLElement {
  switch (b.is) {
    case 'properties': return properties(b.pairs)
    case 'heading': return element(`h${b.level}` as 'h1', '', inline(b.text))
    case 'paragraph': return element('p', '', inline(b.text))
    case 'quote': return element('blockquote', '', inline(b.text))
    case 'code': return element('pre', '', b.text)
    case 'rule': return element('hr')
    case 'image': return picture(b.target, b.width)
    case 'table': return table(b.rows)
    case 'item': {
      const box = element('input')
      box.type = 'checkbox'
      box.disabled = true
      box.checked = b.done === true
      const e = element('div', b.done ? 'item done' : 'item', b.done === undefined ? element('span', 'marker', /\d/.test(b.marker) ? b.marker : '•') : box, element('span', '', inline(b.text)))
      e.style.marginLeft = `${b.indent * 20}px`
      return e
    }
  }
}

export const render = (text: string) => blocksOf(text).map(block)
