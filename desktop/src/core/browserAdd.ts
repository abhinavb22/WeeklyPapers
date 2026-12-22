// Papers sent from a browser as weeklypapers://add?doi=&pmid=&arxiv=&title=&url=. Ported from App/BrowserAdd.swift.
import { fetchCitation, type Citation } from './citations'
import { request } from './http'
import { paperWithDoi, searchArXivFields } from './importSearch'
import { draftLink, emptyDraft, findDois, manualPaper, typedArxivIds } from './imports'
import type { Paper } from './papers'
import { fetchPubMedRecord } from './pubmed'
import { decodeEntities } from './text'
import { fetchDetails } from './topicSearch'

const SCHEME = 'weeklypapers:'
export interface AddRequest { doi?: string; pmid?: string; arxiv?: string; title?: string; url?: string }
export type AppLink = { add: AddRequest } | { open: string } | { readingList: true }

/** The app's own links. Any web page can open one, so what they say is only ever looked up. */
export function readLink(link: string): AppLink | undefined {
  if (!URL.canParse(link)) return undefined
  const { protocol, host, searchParams } = new URL(link)
  if (protocol !== SCHEME) return undefined
  const field = (name: string) => searchParams.get(name)?.trim().slice(0, 4000) || undefined
  if (host === 'add') return { add: { doi: field('doi'), pmid: field('pmid'), arxiv: field('arxiv'), title: field('title')?.slice(0, 300), url: field('url') } }
  if (host === 'reading-list') return { readingList: true }
  const id = field('id')
  return host === 'open' && id ? { open: id } : undefined
}

/** The one among a program's arguments, on Windows and Linux. */
export const linkArgument = (args: string[]) => args.find((a) => a.toLowerCase().startsWith(SCHEME))

const pageOf = ({ url }: AddRequest) => url && /^https?:/i.test(url) && URL.canParse(url) ? new URL(url) : undefined
const isAt = (page: URL | undefined, site: string) => page !== undefined && (page.hostname === site || page.hostname.endsWith(`.${site}`))

/** A DOI in the address, or Nature's article ids (nature.com/articles/s41586-024-01234-5 is 10.1038/s41586-024-01234-5). */
export function doiInAddress(page: URL): string | undefined {
  let text = page.href
  try { text = decodeURIComponent(text) } catch { /* a stray % */ }
  const written = /10\.\d{4,9}\/[^\s?#&]+/.exec(text)?.[0]
  if (written) {
    let doi = written.replace(/\/+$/, '')
    // bioRxiv's versions: 10.1101/2024.01.02.573000v1.full.pdf
    doi = doi.replace(/^(10\.(?:1101|64898)\/[\d.]+)v\d+.*$/i, '$1')
    while (/(?:\/(?:pdf|epdf|full|abstract|html)|\.pdf|\.full)$/i.test(doi)) doi = doi.replace(/[./][a-z]+$/i, '')
    return findDois(doi)[0]
  }
  const id = isAt(page, 'nature.com') && /^\/articles\/([a-z0-9.-]+?)(?:\.pdf)?\/?$/i.exec(page.pathname)?.[1]
  return id ? `10.1038/${id}` : undefined
}

/** From a page's own tags for reference managers. */
export function doiInPage(html: string): string | undefined {
  const tags = [...html.slice(0, 400_000).matchAll(/<meta\s[^>]+>/gi)].map(([tag]) => {
    const value = (key: string) => { const m = new RegExp(`\\s${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag); return decodeEntities(m?.[1] ?? m?.[2] ?? '') }
    return { name: value('name').toLowerCase(), content: value('content') }
  })
  for (const name of ['citation_doi', 'prism.doi', 'bepress_citation_doi', 'dc.identifier.doi', 'dc.identifier']) {
    const doi = tags.filter((t) => t.name === name).flatMap((t) => findDois(t.content))[0]
    if (doi) return doi
  }
  return undefined
}

/** Reads the page once. Never this computer's or the local network's: any web page could be asking. */
async function fetchPageDoi(page: URL): Promise<string | undefined> {
  if (/\.pdf$/i.test(page.pathname) || !page.hostname.includes('.') || /^[\d.]+$|:|\.(?:local|localhost|internal|lan|home|test)$/i.test(page.hostname)) return undefined
  return doiInPage(await request(page.href, page.hostname, { credentials: 'omit', headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(15_000) }))
}

const KINDS: Record<string, string> = {
  'article-journal': 'Article', 'paper-conference': 'Conference paper', article: 'Preprint', chapter: 'Book chapter', thesis: 'Thesis', dataset: 'Dataset',
}

/** One that isn't in PubMed or on a preprint server, as if added by hand. */
function paperFromCitation(c: Citation, doi: string, page?: URL): Paper {
  const type = KINDS[c.type] ?? 'Other'
  return {
    ...manualPaper({
      ...emptyDraft(), title: c.title, authors: c.author.map((n) => n.literal ?? [n.given, n.family].filter(Boolean).join(' ')).join('\n'),
      type, source: c['container-title'] ?? c.publisher ?? '', link: draftLink(c.URL ?? '') ?? page?.href ?? '', doi, abstract: c.abstract ?? '',
    }, new Date()),
    firstAuthorFamily: c.author[0]?.family ?? c.author[0]?.literal,
    date: c.issued?.['date-parts'][0].map((n) => String(n).padStart(2, '0')).join('-') ?? '',
  }
}

/** The page itself, for one that doesn't say which paper it is. */
export function pageAsPaper(asked: AddRequest): Paper | undefined {
  const page = pageOf(asked)
  return page && manualPaper({ ...emptyDraft(), title: asked.title ?? page.hostname, link: page.href, source: page.hostname, type: 'Other' }, new Date())
}

/** What's being looked up, in words. */
export const describe = ({ doi, pmid, arxiv, title, url }: AddRequest): string =>
  doi ? `DOI ${doi}` : pmid ? `PMID ${pmid}` : arxiv ? `arXiv ${arxiv}` : title ?? url ?? 'the paper'

/** Only from places that are surely arXiv's: other DOIs can have the same digits. */
export function arxivIn(asked: AddRequest): string | undefined {
  const page = pageOf(asked)
  return typedArxivIds([asked.arxiv ?? '', findDois(asked.doi ?? '')[0] ?? '', isAt(page, 'arxiv.org') ? page!.origin + page!.pathname : ''].join(' '))[0]
}

/** The paper a page is about, or why it can't be told. Only its details are fetched, never a PDF. */
export async function resolve(asked: AddRequest): Promise<{ paper: Paper } | { reason: string }> {
  let failure: Error | undefined
  const tried = <T>(answer: Promise<T>) => answer.catch((e: Error) => { failure ??= e; return undefined })
  const page = pageOf(asked)
  const pmid = /^\d{1,9}$/.test(asked.pmid ?? '') ? asked.pmid : undefined
  let doi: string | undefined = findDois(asked.doi ?? '')[0]
  const arxiv = arxivIn(asked)
  if (!doi && !pmid && !arxiv && page) {
    doi = doiInAddress(page)
    // A page that won't answer is like one that doesn't say.
    doi ??= await fetchPageDoi(page).catch(() => undefined)
  }

  if (pmid) {
    const paper = await tried(fetchPubMedRecord(pmid)) ?? (await tried(fetchDetails([pmid])))?.[0]
    if (paper) return { paper }
  }
  if (doi && !/^10\.48550\/arxiv\./i.test(doi)) {
    const paper = await tried(paperWithDoi(doi))
    if (paper) return { paper }
  }
  if (arxiv) {
    const paper = (await tried(searchArXivFields({ title: '', author: '', journal: '', pmid: '', doi: arxiv })))?.[0]
    if (paper) return { paper }
  }
  // Not when a service failed: the paper may well be there, with better details.
  if (doi && !failure) {
    const record = await tried(fetchCitation({ id: '', journal: 'manual', title: '', authors: [], date: '', isOpenAccess: false, storedDOI: doi }))
    if (record?.title) return { paper: paperFromCitation(record, doi, page) }
  }

  if (failure) return { reason: `${failure.message[0].toUpperCase()}${failure.message.slice(1)}, so the paper couldn’t be looked up. Try again in a moment.` }
  if (doi) return { reason: `Couldn’t find DOI ${doi} in PubMed, bioRxiv, medRxiv, arXiv or at doi.org.` }
  if (pmid) return { reason: `Couldn’t find PMID ${pmid} in PubMed.` }
  if (arxiv) return { reason: `Couldn’t find ${arxiv} on arXiv.` }
  return { reason: 'This page doesn’t say which paper it is (no DOI, PMID or arXiv id). Open the paper’s own page, not a search or its PDF, and try again.' }
}
