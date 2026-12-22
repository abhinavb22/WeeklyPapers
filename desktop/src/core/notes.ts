// Notes are Markdown files in Notes/, one per paper (named like its PDF) or standalone.
// Ported from App/PaperNotes.swift, App/NoteMarkdown.swift, App/Views/NotesListView.swift and App/Views/StandaloneNotes.swift.
import { articleURL, displayJournal, doiOf, pmidOf, suggestedFileName, type Paper } from './papers'
import type { JournalID } from './journals'

export const noteFileName = (p: Paper) => suggestedFileName(p).replace(/\.pdf$/, '.md')

const quoted = (s: string) => `"${s.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
const SUMMARY = '## My summary'

/** What a paper's note starts with. It's only written once something is typed. */
export function noteTemplate(p: Paper): string {
  const doi = doiOf(p), pmid = pmidOf(p)
  return [
    '---', `title: ${quoted(p.title)}`,
    ...(p.authors.length ? ['authors:', ...p.authors.slice(0, 30).map((a) => `  - ${quoted(a)}`)] : []),
    `journal: ${quoted(displayJournal(p))}`,
    ...(p.date ? [`date: ${p.date}`] : []),
    ...(doi ? [`doi: ${quoted(doi)}`] : []),
    ...(pmid ? [`pmid: ${quoted(pmid)}`] : []),
    `url: ${quoted(articleURL(p))}`,
    `pdf: ${quoted(`[[Papers/${suggestedFileName(p)}]]`)}`,
    'tags:', '  - paper', '---', '', `# ${p.title}`, '', SUMMARY, '', '', '## Notes', '', '',
  ].join('\n')
}

export const standaloneNote = (title: string, today: string) =>
  ['---', `title: ${quoted(title)}`, `created: ${today}`, 'tags:', '  - note', '---', '', `# ${title}`, '', ''].join('\n')

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i

/** A title as a file name that Macs, Windows and Linux all accept, without ".md". */
export function noteNameFor(title: string): string {
  // oxlint-disable-next-line no-control-regex
  const name = title.replace(/[/\\:]/g, '-').replace(/[?*"<>|\x00-\x1f]/g, '').trim().replace(/^\.+/, '').trim().slice(0, 60).replace(/[. ]+$/, '')
  return !name ? 'Untitled note' : RESERVED.test(name) ? `${name} note` : name
}

/** The properties between the --- lines at the top, and the lines after them. */
function split(text: string): { properties?: string[]; body: string[] } {
  const lines = text.split('\n')
  const end = lines[0].trim() === '---' ? lines.findIndex((l, i) => i > 0 && l.trim() === '---') : -1
  return end < 0 ? { body: lines } : { properties: lines.slice(1, end), body: lines.slice(end + 1) }
}

/** A simple `key: value` property. */
export function noteProperty(key: string, text: string): string | undefined {
  const line = split(text).properties?.find((l) => l.startsWith(`${key}:`))
  const value = line?.slice(key.length + 1).trim() ?? ''
  return (/^".*"$/.test(value) && value.length > 1 ? value.slice(1, -1).replace(/\\(["\\])/g, '$1') : value) || undefined
}

/** The text under a "Summary" or "My summary" heading, up to the next heading. */
export function noteSummary(text: string): string | undefined {
  const { body } = split(text)
  const start = body.findIndex((l) => /^\s*#{1,6}\s*(my\s+)?summary\s*:?\s*$/i.test(l))
  if (start < 0) return undefined
  const rest = body.slice(start + 1)
  const end = rest.findIndex((l) => /^\s*#{1,6}\s/.test(l))
  return rest.slice(0, end < 0 ? undefined : end).join('\n').replace(/<!--[\s\S]*?-->/g, '').trim() || undefined
}

/** What the Notes page shows for a note. */
export interface NoteEntry {
  file: string
  modified: number
  title: string
  journal?: string
  /** Where its paper came from, for the journal's colour. */
  source?: JournalID
  date?: string
  snippet?: string
  /** The snippet is "My summary". */
  summarised: boolean
  /** About one paper, even if that paper is no longer in the app. */
  linked: boolean
  paperId?: string
  /** What the search box looks in. */
  text: string
}

export function noteEntry(file: string, modified: number, text: string, paper?: Paper): NoteEntry {
  const linked = paper !== undefined || noteProperty('pdf', text) !== undefined || noteProperty('doi', text) !== undefined
  const written = linked ? noteSummary(text) : undefined
  const summary = written && plainText(written)
  const start = plainText(split(text).body.map((l) => l.trim()).filter((l) => l && !/^(#|<!--|!\[\[)/.test(l)).slice(0, 3).join(' '))
  return {
    file, modified, linked, text, paperId: paper?.id, source: paper?.journal,
    title: paper?.title ?? noteProperty('title', text) ?? file.replace(/\.md$/i, '').replaceAll('_', ' '),
    journal: paper ? displayJournal(paper) : noteProperty('journal', text),
    date: paper?.date ?? noteProperty('date', text),
    snippet: summary ?? (start || undefined), summarised: summary !== undefined,
  }
}

/** Changes the title property, and the first heading if it was the old title. */
export function retitled(text: string, title: string, fallback: string): string {
  const old = noteProperty('title', text) ?? fallback
  const { properties, body } = split(text)
  const heading = body.findIndex((l) => l.startsWith('# '))
  if (heading >= 0 && body[heading].slice(2).trim() === old) body[heading] = `# ${title}`
  if (!properties) return body.join('\n')
  const at = properties.findIndex((l) => l.startsWith('title:'))
  if (at >= 0) properties[at] = `title: ${quoted(title)}`
  else properties.push(`title: ${quoted(title)}`)
  return ['---', ...properties, '---', ...body].join('\n')
}

/** "Wang et al. 2026, Cell" */
export function shortCitation(p: Paper): string {
  const surname = p.firstAuthorFamily ?? p.authors[0]?.split(' ').filter(Boolean).at(-1)
  return `${[surname && (p.authors.length > 1 ? `${surname} et al.` : surname), p.date.slice(0, 4)].filter(Boolean).join(' ')}, ${displayJournal(p)}`
}

/** A line about a paper, for a standalone note. */
export function paperReference(p: Paper): string {
  const doi = doiOf(p)
  return `- **${shortCitation(p)}**: ${p.title}${doi ? ` ([doi](https://doi.org/${doi}))` : ''}`
}

// MARK: Markdown

export type Block =
  | { is: 'properties'; pairs: [string, string][] }
  | { is: 'heading'; level: number; text: string }
  | { is: 'item'; indent: number; marker: string; text: string; done?: boolean }
  | { is: 'quote' | 'code' | 'paragraph'; text: string }
  | { is: 'rule' }
  | { is: 'image'; target: string; width?: number }
  | { is: 'table'; rows: string[][] }

/** A line that's only a picture: ![[name.png]], ![[name.png|400]] or ![alt](path). */
export function imageIn(line: string): { target: string; width?: number } | undefined {
  const wiki = /^!\[\[([^\]|]+)(?:\|(\d+)(?:x\d+)?)?\]\]$/.exec(line.trim())
  if (wiki) return { target: wiki[1].trim(), width: Number(wiki[2]) || undefined }
  const plain = /^!\[([^\]]*)\]\(<?([^)>]+?)>?\)$/.exec(line.trim())
  return plain ? { target: plain[2].trim(), width: Number(plain[1].split('|').at(-1)) || undefined } : undefined
}

export const isTableRule = (line = '') => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)

export const cellsOf = (line: string) =>
  line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\(.)/g, '$1'))

/** How many lines from `start` are a table; 0 when it isn't one. */
export function tableLength(lines: string[], start: number): number {
  if (!lines[start].includes('|') || imageIn(lines[start]) || !isTableRule(lines[start + 1])) return 0
  let end = start + 2
  while (end < lines.length && lines[end].includes('|') && !imageIn(lines[end])) end++
  return end - start
}

/** In the footer of every page of notes in a PDF. The Swift app looks for the same words, so they can't change. */
export const NOTES_PAGE = 'Weekly Papers notes'

/** The authors on one line, and where and when it was published on the next. */
export function printedAbout(pairs: [string, string][]): string {
  const of = (key: string) => pairs.find(([k]) => k === key)?.[1]
  return [of('authors'), ['journal', 'date', 'doi'].map(of).filter(Boolean).join('  ·  ')].filter(Boolean).join('\n')
}

/** Properties worth reading: long author lists are cut short, and the title and tags left out. */
export function shownProperties(lines: string[]): [string, string][] {
  const pairs: [string, string[]][] = []
  const value = (s: string) => s.trim().replace(/^"(.*)"$/, '$1').replace(/\\(["\\])/g, '$1')
  for (const line of lines) {
    const item = /^\s*- (.*)$/.exec(line), pair = /^([^\s:][^:]*):(.*)$/.exec(line)
    if (item) pairs.at(-1)?.[1].push(value(item[1]))
    else if (pair) pairs.push([pair[1].trim(), pair[2].trim() ? [value(pair[2])] : []])
  }
  return pairs.filter(([key, values]) => values.length && key !== 'title' && key !== 'tags')
    .map(([key, values]) => [key, key === 'authors' && values.length > 4 ? `${values.slice(0, 3).join(', ')} et al.` : values.join(', ')])
}

export function blocksOf(text: string): Block[] {
  const { properties, body } = split(text)
  const blocks: Block[] = properties ? [{ is: 'properties', pairs: shownProperties(properties) }] : []
  const add = (is: 'quote' | 'paragraph', line: string) => {
    const last = blocks.at(-1)
    if (last?.is === is && !gap) last.text += `\n${line}`
    else blocks.push({ is, text: line })
  }
  let gap = true
  for (let i = 0; i < body.length; i++) {
    const line = body[i], t = line.trim()
    const table = tableLength(body, i), image = imageIn(t)
    const heading = /^(#{1,6})\s+(.*)$/.exec(t), item = /^([-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(t)
    if (t.startsWith('```')) {
      const end = body.findIndex((l, k) => k > i && l.trim().startsWith('```'))
      blocks.push({ is: 'code', text: body.slice(i + 1, end < 0 ? undefined : end).join('\n') })
      i = end < 0 ? body.length : end
    } else if (table) {
      blocks.push({ is: 'table', rows: body.slice(i, i + table).filter((_, k) => k !== 1).map(cellsOf) })
      i += table - 1
    } else if (image) blocks.push({ is: 'image', ...image })
    else if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) blocks.push({ is: 'rule' })
    else if (heading) blocks.push({ is: 'heading', level: heading[1].length, text: heading[2] })
    else if (item) {
      const indent = Math.floor(/^\s*/.exec(line)![0].replaceAll('\t', '    ').length / 2)
      blocks.push({ is: 'item', indent, marker: item[1], text: item[3], ...(item[2] ? { done: item[2] !== ' ' } : {}) })
    } else if (t.startsWith('>')) add('quote', t.slice(1).trim())
    else if (t) add('paragraph', t)
    gap = !t
  }
  return blocks
}

export type InlineKind = 'code' | 'bold' | 'italic' | 'strike' | 'mark' | 'wiki' | 'link'
export interface Inline {
  kind: InlineKind
  /** Whole match, then what's inside its markers. */
  from: number; to: number; innerFrom: number; innerTo: number
  href?: string
}

/** Earlier ones win: nothing is styled inside code, for example. */
const INLINE: [InlineKind, RegExp][] = [
  ['code', /`([^`\n]+)`/dg],
  ['wiki', /\[\[([^\]\n]+)\]\]/dg],
  ['link', /(?<!!)\[([^\]\n]+)\]\(([^)\s]+)\)/dg],
  ['bold', /\*\*(?=\S)(.+?)(?<=\S)\*\*/dg],
  ['bold', /(?<![_\w])__(?=\S)(.+?)(?<=\S)__(?![_\w])/dg],
  ['strike', /~~(?=\S)(.+?)(?<=\S)~~/dg],
  ['mark', /==(?=\S)(.+?)(?<=\S)==/dg],
  ['italic', /(?<![*\w])\*(?![\s*])([^\n*]+?)(?<!\s)\*(?![*\w])/dg],
  ['italic', /(?<![_\w])_(?![\s_])([^\n_]+?)(?<!\s)_(?![_\w])/dg],
]

/** Bold, links and so on in one line. They may sit inside each other but never overlap partly. */
export function inlinesOf(line: string): Inline[] {
  const found: Inline[] = []
  for (const [kind, pattern] of INLINE) {
    for (const m of line.matchAll(pattern)) {
      const [from, to] = m.indices![0]!, [innerFrom, innerTo] = m.indices![1]!
      const fits = found.every((f) => to <= f.from || from >= f.to
        || (from >= f.innerFrom && to <= f.innerTo && f.kind !== 'code' && f.kind !== 'wiki')
        || (f.from >= innerFrom && f.to <= innerTo))
      if (fits) found.push({ kind, from, to, innerFrom, innerTo, href: kind === 'link' ? m[2] : undefined })
    }
  }
  return found.sort((a, b) => a.from - b.from || b.to - a.to)
}

/** The words without their markers, for previews. */
export const plainText = (text: string): string => text.split('\n').map((line) => {
  let out = '', at = 0
  for (const i of inlinesOf(line)) {
    if (i.from < at) continue
    const inner = line.slice(i.innerFrom, i.innerTo)
    out += line.slice(at, i.from) + (i.kind === 'code' ? inner : i.kind === 'wiki' ? wikiName(inner) : plainText(inner))
    at = i.to
  }
  return out + line.slice(at)
}).join('\n')

/** What a [[wiki link]] shows: its alias, or the name of what it points to. */
export const wikiName = (inner: string) => inner.includes('|') ? inner.slice(inner.indexOf('|') + 1) : inner.split('/').at(-1)!.replace(/\.md$/, '')
