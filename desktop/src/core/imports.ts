// Which paper a PDF is, and papers typed in by hand. Ported from App/PDFIdentifier.swift and App/ManualAdd.swift. The searches are in importSearch.ts.
import type { PdfAbout } from '../pdf/types'
import type { Paper } from './papers'
import { isoDay } from './schedule'
import { uniqueBy } from './text'

/** The fields of the Imports page. */
export interface ImportFields { title: string; author: string; journal: string; doi: string; pmid: string }

// MARK: Reading a PDF

export interface Reading {
  /** The words of the first pages. */
  words: Set<string>
  /** Best first. */
  dois: string[]
  arxivIds: string[]
  /** The PDF's own title field, if it looks like a real title. */
  title?: string
}

/** Lowercase letters and digits. Ligatures are expanded, and words broken at the end of a line joined. */
export const wordsOf = (s: string): string[] => s.normalize('NFKC').replace(/-\r?\n|\u00AD/g, '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/** fileName: arXiv's downloads are named like "2401.12345v2.pdf". */
export function readingOf(about: PdfAbout, fileName: string): Reading {
  const meta = [about.title, about.subject, about.keywords].join(' ')
  const title = about.title.trim()
  const named = /^(\d{4}\.\d{4,5})(v\d+)?\.pdf$/i.exec(fileName)?.[1]
  // "Microsoft Word - draft3.docx", "untitled" and file names say nothing.
  const junk = wordsOf(title).length < 4 || /\.pdf$|microsoft word/i.test(title)
  return {
    words: new Set(wordsOf(about.text)),
    dois: uniqueBy([...findDois(meta), ...findDois(about.text)], (d) => d.toLowerCase()),
    arxivIds: [...new Set([...findArxivIds(`${meta}\n${about.text}`), ...(named ? [named] : [])])],
    title: junk ? undefined : title,
  }
}

/** Ones written right after "doi" come first: the others may be references. */
export function findDois(text: string): string[] {
  const labelled: string[] = [], others: string[] = []
  for (const match of text.matchAll(/10\.\d{4,9}\/[^\s"<>]+/g)) {
    let doi = match[0]
    // A bracket around the DOI, not in it as in 10.1016/S0092-8674(23)00123-4.
    while (/[.,;:)\]}']$/.test(doi) && !(doi.endsWith(')') && doi.split('(').length >= doi.split(')').length)) doi = doi.slice(0, -1)
    const before = text.slice(Math.max(0, match.index - 12), match.index)
    ;(/doi/i.test(before) ? labelled : others).push(doi)
  }
  return [...labelled, ...others]
}

/** Only ids clearly marked as arXiv's, without the version. */
export const findArxivIds = (text: string): string[] => [...new Set([...text.matchAll(
  /(?:arxiv\s*:\s*|arxiv\.org\/(?:abs|pdf)\/|10\.48550\/arxiv\.)(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})/gi)].map((m) => m[1]))]

/** Whether nearly all of a title's words are on the PDF's first pages. */
export function titleIsIn(title: string, { words }: Reading): boolean {
  const wanted = wordsOf(title).filter((w) => w.length >= 3)
  return wanted.length > 0 && wanted.filter((w) => words.has(w)).length / wanted.length >= 0.8
}

/** The same but for punctuation, or nearly. */
export function sameTitle(a: string, b: string): boolean {
  const x = new Set(wordsOf(a)), y = new Set(wordsOf(b))
  const shared = [...x].filter((w) => y.has(w)).length
  return shared > 0 && shared / x.size >= 0.9 && shared / y.size >= 0.9
}

// MARK: Typed ids

/** Plain, as a doi.org link or after "doi:", separated by commas or spaces. */
export const typedDois = (text: string): string[] => text.split(/[,;\s]+/)
  .map((d) => d.replace(/^(?:https?:\/\/)?(?:dx\.)?doi\.org\/|^doi:/i, '').replace(/[.,;)]+$/, ''))
  .filter((d) => /^10\..*\//.test(d))

/** "2401.12345", "arXiv:2401.12345v2", "hep-th/0601001", an arxiv.org link or arXiv's DOI. The same digits inside another DOI don't count. */
export const typedArxivIds = (text: string): string[] => [...new Set(text.split(/[,;\s]+/).flatMap((part) => {
  const id = /^(?:.*arxiv(?:\.org\/(?:abs|pdf)\/|[:.]))?(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z]{2})?\/\d{7}(?:v\d+)?)(?:\.pdf)?$/i.exec(part)?.[1]
  return id ?? []
}))]

// MARK: Papers added by hand

/** Technical reports, theses, and anything else that isn't in PubMed or a preprint server. */
export interface ManualDraft {
  title: string
  /** One a line, or separated by semicolons. */
  authors: string
  /** "2024", "2024-03" or "2024-03-15"; empty for today. */
  date: string
  type: string
  /** The institution or series. */
  source: string
  link: string
  doi: string
  abstract: string
}
export const MANUAL_TYPES = ['Technical report', 'Thesis', 'White paper', 'Working paper', 'Book chapter', 'Preprint', 'Review', 'Dataset', 'Presentation', 'Other']
export const emptyDraft = (): ManualDraft => ({ title: '', authors: '', date: '', type: MANUAL_TYPES[0], source: '', link: '', doi: '', abstract: '' })

export function draftDate(typed: string): string | undefined {
  const date = typed.trim().replace(/[/.]/g, '-')
  return /^(19|20)\d{2}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/.test(date) ? date : undefined
}

/** Undefined if it isn't a web address. */
export function draftLink(typed: string): string | undefined {
  const link = typed.trim()
  const url = /^[a-z][a-z\d+.-]*:\/\//i.test(link) ? link : `https://${link}`
  return /^https?:\/\//i.test(url) && URL.canParse(url) ? url : undefined
}

/** What stops it from being added. */
export function draftProblem({ title, date, link }: ManualDraft): 'title' | 'date' | 'link' | undefined {
  if (!title.trim()) return 'title'
  if (date.trim() && !draftDate(date)) return 'date'
  if (link.trim() && !draftLink(link)) return 'link'
  return undefined
}

/** Fills empty fields from the PDF. */
export function prefilled(draft: ManualDraft, about: PdfAbout, fileName: string): ManualDraft {
  const { title, dois } = readingOf(about, fileName)
  const author = /microsoft/i.test(about.author) ? '' : about.author.trim()
  return {
    ...draft,
    title: draft.title || title || '',
    authors: draft.authors || author.replaceAll(' and ', '; ').replaceAll(',', ';'),
    date: draft.date || (/^D:((?:19|20)\d{2})/.exec(about.created)?.[1] ?? ''),
    doi: draft.doi || dois[0] || '',
  }
}

export function manualPaper(draft: ManualDraft, now: Date): Paper {
  const authors = draft.authors.split(/[;\n]/).map((a) => a.trim()).filter(Boolean)
  const [first = ''] = authors
  return {
    id: `manual-${crypto.randomUUID().slice(0, 8)}`,
    journal: 'manual',
    title: draft.title.trim().replace(/\s+/g, ' '),
    authors,
    firstAuthorFamily: (first.includes(',') ? first.split(',')[0] : first.split(' ').at(-1))?.trim() || undefined,
    date: draftDate(draft.date) ?? isoDay(now),
    isOpenAccess: false,   // unknown
    crossrefAbstract: draft.abstract.trim() || undefined,
    feedType: draft.type,
    journalName: draft.source.trim() || draft.type,
    storedDOI: typedDois(draft.doi)[0],
    link: draft.link.trim() ? draftLink(draft.link) : undefined,
  }
}
