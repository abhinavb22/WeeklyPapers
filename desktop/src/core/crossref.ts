// Ported from CrossrefClient and TOCFeed in App/Sources.swift.
import { request, SourceError, withQuery } from './http'
import { FLAGSHIP, JOURNALS, type JournalID } from './journals'
import { doiOf, type Issue, type Paper } from './papers'
import { addDays, isoDay } from './schedule'
import { htmlText } from './text'

interface DateParts { 'date-parts': (number | null)[][] }
export interface CrossrefItem {
  DOI: string
  title?: string[]
  volume?: string
  issue?: string
  author?: { given?: string; family?: string; name?: string; ORCID?: string }[]
  license?: { URL: string }[]
  'published-print'?: DateParts
  'published-online'?: DateParts
  page?: string
  abstract?: string
  'alternative-id'?: string[]
}

export async function fetchCurrentIssue(journal: JournalID, today = new Date()): Promise<Issue> {
  const { issn, weekly, tocFeed } = JOURNALS[journal]
  // Monthly journals often give only the month, which counts as the 1st, so look further back.
  const from = isoDay(addDays(today, weekly ? -35 : -100))
  // Checks run the day before an issue is dated; next week's issue is 7 days later, so it never shows early.
  const until = isoDay(addDays(today, 2))
  const items = async (kind: 'print' | 'online'): Promise<CrossrefItem[]> => JSON.parse(await request(withQuery(`https://api.crossref.org/journals/${issn}/works`, {
    filter: `from-${kind}-pub-date:${from},until-${kind}-pub-date:${until}`,
    rows: 1000,
    select: 'DOI,title,volume,issue,author,license,published-print,published-online,page,abstract,alternative-id',
  }), 'Crossref')).message.items
  // Online-only journals have no print dates: then the latest issue among papers published online.
  let issue = makeIssue(await items('print'), journal)
  if (!issue && !FLAGSHIP.includes(journal)) issue = makeIssue(await items('online'), journal)
  if (!issue) throw new SourceError('Crossref doesn’t list a current issue yet')
  const feed = tocFeed ? await request(tocFeed, 'Journal feed').then(parseTocFeed, () => undefined) : undefined
  return feed ? addFeed(issue, feed) : issue
}

/** The latest issue among the items, or undefined if none has an issue number. */
export function makeIssue(items: CrossrefItem[], journal: JournalID): Issue | undefined {
  // By volume first: issue numbers start again each year, so January's issue 1 must beat December's 52.
  const integer = (s?: string) => s && /^[+-]?\d+$/.test(s) ? Number(s) : undefined
  const keyed = items.flatMap((item) => {
    const number = integer(item.issue)
    return number === undefined ? [] : [{ item, volume: integer(item.volume) ?? -1, number }]
  })
  if (!keyed.length) return undefined
  const latest = keyed.reduce((a, b) => b.volume > a.volume || (b.volume === a.volume && b.number > a.number) ? b : a)
  const inIssue = keyed.filter((k) => k.volume === latest.volume && k.number === latest.number).map((k) => k.item)

  const papers = inIssue.flatMap((item) => makePaper(item, journal) ?? []).sort(newestFirst)
  // Cell prints only the month: then the latest online date in the issue.
  const printed = inIssue.map((i) => isoDate(i['published-print'])).find(Boolean)
  return {
    journal,
    volume: inIssue.find((i) => i.volume != null)?.volume ?? '',
    number: String(latest.number),
    dateText: longDate(printed ?? papers[0]?.date),
    papers,
  }
}

function makePaper(item: CrossrefItem, journal: JournalID): Paper | undefined {
  const title = htmlText(item.title?.[0] ?? '')
  if (!title || isCorrection(title)) return undefined
  const doi = item.DOI.toLowerCase()
  const { doiPrefix } = JOURNALS[journal]
  const authors = item.author ?? []
  return {
    id: doi.startsWith(doiPrefix) ? doi.slice(doiPrefix.length) : doi,
    journal,
    title,
    authors: authors.map((a) => a.name ?? [a.given, a.family].filter((n) => n != null).join(' ')),
    firstAuthorFamily: authors[0]?.family ?? authors[0]?.name,
    authorDetails: authors.map((a) => ({
      given: a.given ?? '', family: a.family ?? a.name ?? '', orcid: a.ORCID?.replace(/^https?:\/\/orcid\.org\//, ''),
    })),
    date: isoDate(item['published-online']) ?? isoDate(item['published-print']) ?? '',
    isOpenAccess: (item.license ?? []).some((l) => l.URL.includes('creativecommons.org')),
    pages: item.page,
    crossrefAbstract: htmlText(item.abstract ?? '').replace(/^Abstract /, '') || undefined,
    pii: item['alternative-id']?.find((id) => id.startsWith('S') && id.length >= 17),
  }
}

const isCorrection = (title: string) =>
  /^(Author|Publisher)?\s*Correction|^Retraction|^Editorial Expression of Concern|^Addendum|^Erratum/i.test(title)

export const newestFirst = (a: Paper, b: Paper) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0

/** Only complete dates; Crossref often gives just the month. */
function isoDate(parts?: DateParts): string | undefined {
  const [y, m, d] = parts?.['date-parts'][0] ?? []
  return y && m && d ? `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : undefined
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** "2026-11-26" → "26 November 2026" */
function longDate(iso?: string): string {
  const [y, m, d] = (iso || '').split('-').map(Number)
  return d ? `${d} ${MONTHS[m - 1]} ${y}` : ''
}

// MARK: Table-of-contents feeds (Science, Cell)

export interface FeedItem { type?: string; summary?: string; pii?: string; date?: string; issueID?: string }

/** Items by lowercased DOI. */
export function parseTocFeed(xml: string): Map<string, FeedItem> {
  const items = new Map<string, FeedItem>()
  for (const [item] of xml.matchAll(/<item\b[\s\S]*?<\/item>/g)) {
    const tag = (name: string) => {
      const value = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(item)?.[1]
      return value && htmlText(value.replaceAll('<![CDATA[', '').replaceAll(']]>', '')) || undefined
    }
    const doi = (tag('prism:doi') ?? tag('dc:identifier') ?? '').replace(/^doi:/, '')
    if (!doi.startsWith('10.')) continue
    const summary = tag('description')
    const date = (tag('prism:publicationDate') ?? tag('dc:date'))?.slice(0, 10)
    items.set(doi.toLowerCase(), {
      type: tag('dc:type') ?? tag('prism:section'),
      // One that only repeats the citation ("Science, Volume 394, …") isn't a summary.
      summary: summary?.includes('Volume') && summary.includes('Issue') ? undefined : summary,
      pii: /S\d{4}-\d{4}\(\d{2}\)\d{5}-[\dX]/.exec(item)?.[0],
      date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined,
      issueID: tag('prism:issueIdentifier'),
    })
  }
  return items
}

/** Adds the journal's own labels, short summaries and PDF ids. */
export function addFeed(issue: Issue, feed: Map<string, FeedItem>): Issue {
  const found = (p: Paper) => feed.get(doiOf(p).toLowerCase())
  const papers = issue.papers.map((p): Paper => {
    const item = found(p)
    return item ? { ...p, feedType: item.type, feedSummary: item.summary, pii: item.pii ?? p.pii, date: p.date || item.date || '' } : p
  // Corrections that keep the original title only show in the label.
  }).filter((p) => !/correction|erratum|retraction/i.test(p.feedType ?? ''))
  const result: Issue = { ...issue, papers }
  if (issue.journal === 'cell') {
    const id = papers.map((p) => found(p)?.issueID).find(Boolean)
    result.tocPageURL = id
      ? `https://www.cell.com/cell/issue?pii=${encodeURIComponent(id).replace(/[()]/g, (c) => c === '(' ? '%28' : '%29')}`
      : 'https://www.cell.com/cell/current'
  }
  result.dateText ||= longDate(papers.flatMap((p) => found(p)?.date ?? []).sort().at(-1))
  return result
}
