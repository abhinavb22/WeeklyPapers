// Citation records and the formats they're written in. Ported from App/Citations.swift.
import { articleURL, displayJournal, doiOf, plainTitle, pmidOf, type Paper } from './papers'
import { JOURNALS } from './journals'
import { request, SourceError } from './http'
import { decodeEntities } from './text'

interface Name { family?: string; given?: string; /** A group, e.g. "The UK Biobank Consortium" */ literal?: string }

/** As in Citations/citations.json, which is CSL-JSON. */
export interface Citation {
  id: string
  type: string
  title: string
  author: Name[]
  'container-title'?: string
  'container-title-short'?: string
  /** Year, month, day, as far as known. */
  issued?: { 'date-parts': number[][] }
  volume?: string
  issue?: string
  page?: string
  DOI?: string
  PMID?: string
  PMCID?: string
  URL?: string
  abstract?: string
  publisher?: string
  /** 'doi' from the DOI's own record, 'local' from what the app knows. Not CSL; importers ignore it. */
  source: string
  /** ISO 8601, without fractions of a second (Swift can't read those). */
  checked?: string
}

// MARK: Records

/** What doi.org's sources call things, in CSL's words. */
const TYPES: Record<string, string> = {
  'journal-article': 'article-journal', 'posted-content': 'article', 'book-chapter': 'chapter', dissertation: 'thesis', monograph: 'book',
  'proceedings-article': 'paper-conference',
}
const TEXTS = ['container-title', 'container-title-short', 'volume', 'issue', 'page', 'DOI', 'PMID', 'PMCID', 'URL', 'abstract', 'publisher', 'checked'] as const

const clean = (s: string) => decodeEntities(s.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()

/** Publishers' records are loose: a string, a list of strings or a number. */
function text(value: unknown): string | undefined {
  const first = Array.isArray(value) ? value[0] : value
  return typeof first === 'string' ? clean(first) || undefined : typeof first === 'number' ? String(first) : undefined
}

/** From the file, or from doi.org. */
export function readCitation(raw: Record<string, unknown>): Citation {
  const type = text(raw.type) ?? 'article-journal'
  const date = (raw.issued as Citation['issued'])?.['date-parts']?.[0]?.map(Number).filter((n) => n > 0) ?? []
  const names = Array.isArray(raw.author) ? raw.author as Record<string, unknown>[] : []
  const found = Object.fromEntries(TEXTS.flatMap((key) => { const value = text(raw[key]); return value ? [[key, value]] : [] }))
  return {
    ...found,
    id: text(raw.id) ?? '',
    type: TYPES[type] ?? type,
    title: text(raw.title) ?? '',
    author: names.map((n): Name => {
      const family = text(n.family), given = text(n.given), literal = text(n.literal) ?? text(n.name)
      return family ? { family, ...(given && { given }) } : { literal: literal ?? given ?? '' }
    }).filter((n) => n.family || n.literal),
    ...(date.length && { issued: { 'date-parts': [date] } }),
    source: text(raw.source) ?? 'doi',
  }
}

const nameOf = (full: string): Name => {
  const parts = full.split(' ').filter(Boolean), family = parts.pop()
  return { family, ...(parts.length && { given: parts.join(' ') }) }
}

/** From the paper's own details: papers added by hand, or when the DOI can't be looked up. */
export function localCitation(p: Paper): Citation {
  const issued = p.date.split('-').map(Number).filter((n) => n > 0)
  const journal = p.journal === 'manual' ? p.journalName : p.journal === 'arxiv' || p.journal === 'biorxiv' || p.journal === 'medrxiv' ? JOURNALS[p.journal].name : displayJournal(p)
  const kind = p.feedType?.toLowerCase() ?? ''
  const type = p.journal === 'manual'
    ? kind.includes('thesis') ? 'thesis' : kind.includes('chapter') ? 'chapter' : kind.includes('dataset') ? 'dataset'
      : kind.includes('preprint') ? 'article' : kind.includes('review') ? 'article-journal' : 'report'
    : p.journal === 'arxiv' || p.journal === 'biorxiv' || p.journal === 'medrxiv' ? 'article' : 'article-journal'
  const all: Citation = {
    id: p.id,
    type,
    title: plainTitle(p),
    author: p.authorDetails?.map((n) => n.family ? { family: n.family, ...(n.given && { given: n.given }) } : { literal: n.given }) ?? p.authors.map(nameOf),
    'container-title': p.journal === 'manual' && type !== 'article-journal' ? undefined : journal,
    'container-title-short': p.journalName,
    issued: issued.length ? { 'date-parts': [issued] } : undefined,
    page: p.pages,
    DOI: doiOf(p),
    PMID: pmidOf(p),
    PMCID: p.pmcid,
    URL: p.link ?? articleURL(p),
    abstract: p.crossrefAbstract,
    publisher: p.journal === 'manual' ? p.journalName : undefined,
    source: 'local',
  }
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value)) as unknown as Citation
}

/** Adds what a DOI's record lacks. */
export function merged(c: Citation, p: Paper): Citation {
  const own = localCitation(p)
  const extra = Object.fromEntries((['PMID', 'PMCID', 'abstract', 'container-title-short', 'URL', 'issued'] as const).flatMap((k) => !c[k] && own[k] ? [[k, own[k]]] : []))
  return { ...c, ...extra, id: p.id, title: c.title || own.title, author: c.author.length ? c.author : own.author }
}

/** Asks doi.org, which answers with the publisher's record. Only the DOI is sent. Undefined when it has none. */
export async function fetchCitation(p: Paper): Promise<Citation | undefined> {
  try {
    const body = await request(`https://doi.org/${encodeURI(doiOf(p)).replaceAll('#', '%23').replaceAll('?', '%3F')}`, 'doi.org', {
      headers: { Accept: 'application/vnd.citationstyles.csl+json' }, signal: AbortSignal.timeout(20_000),
    })
    return merged({ ...readCitation(JSON.parse(body)), source: 'doi' }, p)
  } catch (e) {
    // An answer without a record is final for now; no connection isn't.
    if (e instanceof SyntaxError || (e instanceof SourceError && e.status && e.status < 500 && e.status !== 429)) return undefined
    throw e
  }
}

const WEEK = 7 * 86_400_000
/** Not looked up yet, or without success more than a week ago. */
export const isStale = (c: Citation | undefined, now: number) => !c || (c.source !== 'doi' && now - (c.checked ? Date.parse(c.checked) : 0) > WEEK)

/** Laid out as Swift's JSONEncoder does, so the file stays the same whichever app wrote it. */
export function swiftJson(value: unknown, indent = ''): string {
  const inner = `${indent}  `
  const lines = (items: string[], open: string, close: string) => items.length ? `${open}\n${items.map((i) => inner + i).join(',\n')}\n${indent}${close}` : `${open}\n\n${indent}${close}`
  if (Array.isArray(value)) return lines(value.map((v) => swiftJson(v, inner)), '[', ']')
  if (value && typeof value === 'object') {
    return lines(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => `${JSON.stringify(k)} : ${swiftJson(v, inner)}`), '{', '}')
  }
  return JSON.stringify(value)
}

// MARK: Formats

export const STYLES = ['nature', 'hhmi', 'cell', 'science', 'apa', 'nlm'] as const
export const DATA_FORMATS = ['ris', 'bibtex', 'csl'] as const
export type CitationStyle = (typeof STYLES)[number]
export type CitationFormat = CitationStyle | (typeof DATA_FORMATS)[number]

export const FORMATS: Record<CitationFormat, { title: string; short: string; extension: string }> = {
  ris: { title: 'RIS (EndNote, Zotero, Mendeley…)', short: 'RIS', extension: 'ris' },
  bibtex: { title: 'BibTeX (LaTeX, Zotero, BibDesk…)', short: 'BibTeX', extension: 'bib' },
  csl: { title: 'CSL-JSON (Zotero, citation tools)', short: 'CSL-JSON', extension: 'json' },
  nature: { title: 'Nature style', short: 'Nature', extension: 'rtf' },
  hhmi: { title: 'HHMI compliant (Nature style, no journal names)', short: 'HHMI', extension: 'rtf' },
  cell: { title: 'Cell style', short: 'Cell', extension: 'rtf' },
  science: { title: 'Science style', short: 'Science', extension: 'rtf' },
  apa: { title: 'APA (7th edition)', short: 'APA', extension: 'rtf' },
  nlm: { title: 'NLM (PubMed / Vancouver)', short: 'NLM', extension: 'rtf' },
}
export const isStyle = (format: CitationFormat): format is CitationStyle => (STYLES as readonly string[]).includes(format)

/** text is plain; rtf and html, for the styles, have italics and bold. */
export function writeCitations(citations: Citation[], format: CitationFormat): { text: string; rtf?: string; html?: string } {
  if (format === 'ris') return { text: ris(citations) }
  if (format === 'bibtex') return { text: bibtex(citations) }
  if (format === 'csl') return { text: swiftJson(citations.map((c) => ({ ...c, checked: undefined }))) }
  const numbered = format !== 'cell' && format !== 'apa'
  const entries = (numbered ? citations : [...citations].sort(byAuthor)).map((c) => reference(c, format))
  // A single one is for pasting into a sentence or list: no number, no new line.
  const alone = entries.length === 1
  const list = entries.map((runs, i): Run[] => numbered && !alone ? [[`${i + 1}. `], ...runs] : runs)
  return { text: list.map((runs) => runs.map(([s]) => s).join('') + (alone ? '' : '\n')).join(''), rtf: rtf(list, !numbered), html: html(list, !numbered) }
}

const firstFamily = (c: Citation) => c.author[0]?.family ?? c.author[0]?.literal ?? ''
const yearOf = (c: Citation) => c.issued?.['date-parts'][0]?.[0]
const compare = (a: string | number, b: string | number) => a < b ? -1 : a > b ? 1 : 0
const byAuthor = (a: Citation, b: Citation) => compare(firstFamily(a).toLowerCase(), firstFamily(b).toLowerCase()) || compare(yearOf(a) ?? 0, yearOf(b) ?? 0) || compare(a.title, b.title)
/** The order in citations.json. */
export const byFamily = (a: Citation, b: Citation) => compare(firstFamily(a), firstFamily(b)) || compare(yearOf(a) ?? 0, yearOf(b) ?? 0)

function initials(given: string | undefined, dots: boolean, space = ''): string {
  const parts = (given ?? '').replaceAll('.', ' ').split(' ').filter(Boolean).flatMap((w) =>
    // "VK" from Europe PMC: already initials. Hyphenated names: Jean-Luc → J.-L.
    /^\p{Lu}{1,3}$/u.test(w) ? [...w] : [w.split('-').filter(Boolean).map((part) => [...part][0]).join(dots ? '.-' : '-')])
  return parts.map((p) => dots ? `${p}.` : p).join(space)
}

function authorList(names: Name[], style: CitationStyle): string {
  const all = names.map((n) => {
    if (!n.family) return n.literal ?? ''
    if (style === 'nlm') return `${n.family} ${initials(n.given, false)}`.trim()
    const i = initials(n.given, true, style === 'cell' ? '' : ' ')
    return !i ? n.family : style === 'science' ? `${i} ${n.family}` : `${n.family}, ${i}`
  })
  const last = all.at(-1) ?? ''
  const joined = (before: string) => all.length < 2 ? last : `${all.slice(0, -1).join(', ')}${before}${last}`
  switch (style) {
    case 'nature': case 'hhmi': return all.length > 5 ? `${all[0]} et al.` : joined(' & ')
    case 'science': return all.length > 5 ? `${all[0]} et al.` : all.join(', ')
    case 'cell': return all.length > 10 ? `${all.slice(0, 10).join(', ')}, et al.` : joined(', and ')
    case 'apa': return all.length > 20 ? `${all.slice(0, 19).join(', ')}, . . . ${last}` : joined(', & ')
    case 'nlm': return all.length > 6 ? `${all.slice(0, 6).join(', ')}, et al.` : all.join(', ')
  }
}

/** 923-931 → 923-31 */
function shortPages(pages: string): string {
  const [from, to, ...more] = pages.split('-')
  if (!to || more.length || from.length !== to.length || !/^\d+$/.test(from + to)) return pages
  let same = 0
  while (same < from.length - 1 && from[same] === to[same]) same++
  return `${from}-${to.slice(same)}`
}

const titleOf = (c: Citation) => c.title.trim().replace(/\.+$/, '')
const plainPages = (c: Citation) => c.page?.replaceAll('–', '-')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

type Run = [text: string, look?: 'i' | 'b']

/** One entry in a journal's style. */
function reference(c: Citation, style: CitationStyle): Run[] {
  const authors = authorList(c.author, style)
  const authorsDot = !authors ? '' : authors.endsWith('.') ? `${authors} ` : `${authors}. `
  const [year = 'n.d.', month, day] = c.issued?.['date-parts'][0] ?? []
  const journal = c['container-title'] ?? c.publisher ?? ''
  const link = c.DOI && `https://doi.org/${c.DOI}`
  const pages = c.page ? `, ${c.page.replaceAll('-', '–')}` : ''
  const title = titleOf(c)
  switch (style) {
    case 'nature':   // Bezwada, D. et al. Title. Nature 633, 923–931 (2024).
      return [[`${authorsDot}${title}. `], [journal, 'i'], ...(c.volume ? [[' '], [c.volume, 'b'], [pages]] as Run[] : link ? [[` ${link}`]] as Run[] : []), [`${journal ? ' ' : ''}(${year}).`]]
    case 'hhmi':   // Bezwada, D. et al. Title. (2024).
      return [[`${authorsDot}${title}. (${year}).`]]
    case 'science':   // D. Bezwada et al., Title. Nature 633, 923–931 (2024).
      return [[`${authors && `${authors}, `}${title}. `], [journal, 'i'], ...(c.volume ? [[' '], [c.volume, 'b'], [pages]] as Run[] : []),
        [`${journal ? ' ' : ''}(${year}).${!c.volume && link ? ` ${link}` : ''}`]]
    case 'cell':   // Bezwada, D., Perelli, L., and Lesner, N.P. (2024). Title. Nature 633, 923–931. https://doi.org/….
      return [[`${authors && `${authors} `}(${year}). ${title}. `], [journal, 'i'], ...(c.volume ? [[' '], [c.volume, 'i']] as Run[] : []),
        [`${journal ? `${pages}.` : ''}${link ? `${journal ? ' ' : ''}${link}.` : ''}`]]
    case 'apa':   // Bezwada, D., & DeBerardinis, R. J. (2024). Title. Nature, 633(8031), 923–931. https://doi.org/…
      return [[`${authors && `${authors} `}(${year}). ${title}.${journal && ' '}`], [journal, 'i'],
        ...(journal && c.volume ? [[', '], [c.volume, 'i'], [c.issue ? `(${c.issue})` : '']] as Run[] : []), [`${journal && `${pages}.`}${link ? ` ${link}` : ''}`]]
    case 'nlm': {   // Bezwada D, Perelli L, et al. Title. Nature. 2024 Sep;633(8031):923-31. doi: 10…. PMID: 39….
      const short = (c['container-title-short'] ?? journal).replaceAll('.', '')
      const range = plainPages(c)
      const date = [year, MONTHS[month - 1], c.volume ? undefined : day].filter(Boolean).join(' ')
      const where = c.volume ? `;${c.volume}${c.issue ? `(${c.issue})` : ''}${range ? `:${shortPages(range)}` : ''}` : ''
      return [[`${authorsDot}${title}. ${short && `${short}. `}${date}${where}.${c.DOI ? ` doi: ${c.DOI}.` : ''}${c.PMID ? ` PMID: ${c.PMID}.` : ''}${c.PMCID ? ` PMCID: ${c.PMCID}.` : ''}`]]
    }
  }
}

const FONT = 'Times New Roman'

function rtf(entries: Run[][], hanging: boolean): string {
  // Everything outside ASCII as signed 16-bit numbers, as RTF wants it.
  const escaped = (s: string) => s.replace(/[\\{}]/g, '\\$&').replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0) << 16 >> 16}?`)
  const run = ([s, look]: Run) => look ? `{\\${look} ${escaped(s)}}` : escaped(s)
  const paragraph = `\\pard\\sa144${hanging ? '\\li480\\fi-480' : ''} `
  return `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0\\froman ${FONT};}}\\f0\\fs24\n${entries.map((runs) => paragraph + runs.map(run).join('')).join('\\par\n')}${entries.length > 1 ? '\\par' : ''}\n}`
}

function html(entries: Run[][], hanging: boolean): string {
  const escaped = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const run = ([s, look]: Run) => look ? `<${look}>${escaped(s)}</${look}>` : escaped(s)
  const font = `font-family: '${FONT}', serif; font-size: 12pt`
  if (entries.length === 1) return `<span style="${font}">${entries[0].map(run).join('')}</span>`
  return entries.map((runs) => `<p style="${font}; margin: 0 0 7pt${hanging ? ' 24pt; text-indent: -24pt' : ''}">${runs.map(run).join('')}</p>`).join('\n')
}

const RIS_TYPES: Record<string, string> = { report: 'RPRT', thesis: 'THES', chapter: 'CHAP', dataset: 'DATA', book: 'BOOK', 'paper-conference': 'CPAPER' }
const two = (n?: number) => n ? String(n).padStart(2, '0') : ''
const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' ')

function ris(citations: Citation[]): string {
  return citations.map((c) => {
    const [year, month, day] = c.issued?.['date-parts'][0] ?? []
    const pages = plainPages(c), dash = pages?.indexOf('-') ?? -1
    const lines: [string, string | undefined][] = [
      ['TY', RIS_TYPES[c.type] ?? 'JOUR'],
      ...c.author.map((a): [string, string | undefined] => ['AU', a.family ? [a.family, a.given].filter(Boolean).join(', ') : a.literal]),
      ['TI', titleOf(c)], ['T2', c['container-title']], ['JO', c['container-title']], ['J2', c['container-title-short']],
      ['PY', year?.toString()], ['DA', year ? `${year}/${two(month)}/${two(day)}/` : undefined],
      ['VL', c.volume], ['IS', c.issue], ['SP', dash > 0 ? pages!.slice(0, dash) : pages], ['EP', dash > 0 ? pages!.slice(dash + 1) : undefined],
      ['PB', c.publisher], ['DO', c.DOI], ['UR', c.URL], ['AN', c.PMID], ['N1', c.PMID && `PMID: ${c.PMID}`], ['N1', c.PMCID && `PMCID: ${c.PMCID}`],
      ['AB', c.abstract && oneLine(c.abstract)],
    ]
    return `${lines.filter(([, v]) => v).map(([k, v]) => `${k}  - ${v}\r\n`).join('')}ER  - \r\n\r\n`
  }).join('')
}

const BIBTEX_TYPES: Record<string, string> = { report: 'techreport', thesis: 'phdthesis', chapter: 'incollection', book: 'book', 'paper-conference': 'inproceedings' }
const bibEscaped = (s: string) => s.replace(/[\\{}&%$#_]/g, (c) => c === '\\' ? '\\textbackslash{}' : `\\${c}`)
const letters = (s: string) => s.normalize('NFD').toLowerCase().replace(/[^\p{L}]/gu, '')

function bibtex(citations: Citation[]): string {
  const used = new Map<string, number>()
  return citations.map((c) => {
    // Surname, year and the first real word of the title: bezwada2024mitochondrial (b, c… if taken).
    const word = titleOf(c).split(' ').map(letters).find((w) => w.length > 3 && !['with', 'from', 'that', 'this', 'into'].includes(w)) ?? 'paper'
    const [year, month] = c.issued?.['date-parts'][0] ?? []
    const base = `${letters(firstFamily(c)) || 'anon'}${year ?? ''}${word}`
    const n = used.get(base) ?? 0
    used.set(base, n + 1)
    const journal = c['container-title']
    const type = BIBTEX_TYPES[c.type] ?? ((c.type === 'dataset' || c.type === 'article') && !journal ? 'misc' : 'article')
    const publisher = c.publisher && bibEscaped(c.publisher)
    const fields: [string, string | undefined][] = [
      ['author', c.author.map((a) => a.family ? [a.family, a.given].filter(Boolean).map((s) => bibEscaped(s!)).join(', ') : `{${bibEscaped(a.literal ?? '')}}`).join(' and ')],
      ['title', `{${bibEscaped(titleOf(c))}}`],
      [type === 'incollection' || type === 'inproceedings' ? 'booktitle' : 'journal', journal && bibEscaped(journal)],
      ['institution', type === 'techreport' ? publisher : undefined], ['school', type === 'phdthesis' ? publisher : undefined], ['publisher', type === 'book' ? publisher : undefined],
      ['year', year?.toString()], ['month', MONTHS[month - 1]?.toLowerCase()],
      ['volume', c.volume && bibEscaped(c.volume)], ['number', c.issue && bibEscaped(c.issue)], ['pages', plainPages(c)?.replaceAll('-', '--')],
      ['doi', c.DOI], ['url', c.URL], ['pmid', c.PMID], ['pmcid', c.PMCID], ['abstract', c.abstract && bibEscaped(oneLine(c.abstract))],
    ]
    return `@${type}{${base}${n ? String.fromCharCode(97 + Math.min(n, 25)) : ''},\n${fields.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}}`).join(',\n')}\n}\n\n`
  }).join('')
}
