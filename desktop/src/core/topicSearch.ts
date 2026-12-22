// Papers matching a topic's keywords. Ported from PubMedClient in App/Sources.swift and App/ArXiv.swift.
import { chunks, request, withQuery } from './http'
import { ALL_JOURNALS_LIMIT } from './importLimits'
import { JOURNALS } from './journals'
import type { AuthorName, Paper } from './papers'
import { isoDay, type DateWindow } from './schedule'
import { htmlText, uniqueBy, walkXml } from './text'

export const EUROPE_PMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search'
export const ARXIV = 'https://export.arxiv.org/api/query'

/** Papers added to PubMed in the window, in the chosen journals (undefined: any journal). */
export async function searchPubMed(keywords: string[], journals: string[] | undefined, window: DateWindow): Promise<Paper[]> {
  const term = topicTerm(keywords, journals)
  return term ? fetchDetails(await searchPubMedIds(term, journals ? 200 : ALL_JOURNALS_LIMIT, window)) : []
}

/** How many papers that search finds, all of them counted. */
export async function countPubMed(keywords: string[], journals: string[] | undefined, window: DateWindow): Promise<number> {
  const term = topicTerm(keywords, journals)
  return term ? Number((await esearch(term, 0, window)).count) : 0
}

function topicTerm(keywords: string[], journals: string[] | undefined): string | undefined {
  if (!keywords.length || journals?.length === 0) return undefined
  const words = keywords.map((k) => `${k.includes(' ') && !k.startsWith('"') ? `"${k}"` : k}[tiab]`).join(' OR ')
  return journals ? `(${words}) AND (${journals.map((j) => `"${j}"[ta]`).join(' OR ')})` : `(${words})`
}

/** PMIDs, of papers added in the window if there is one. */
export const searchPubMedIds = async (term: string, limit: number, window?: DateWindow, sort?: 'relevance' | 'pub_date') =>
  (await esearch(term, limit, window, sort)).idlist ?? []

async function esearch(term: string, limit: number, window?: DateWindow, sort?: string): Promise<{ count?: string; idlist?: string[] }> {
  // POST: a journal list makes the query too long for a URL.
  const answer = await request('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi', 'PubMed', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      db: 'pubmed', term, retmax: String(limit), retmode: 'json', tool: 'WeeklyPapers', ...(sort && { sort }),
      ...(window && { mindate: isoDay(window.from, '/'), maxdate: isoDay(window.to, '/'), datetype: 'edat' }),
    }).toString(),
  })
  return JSON.parse(answer).esearchresult ?? {}
}

/** Europe PMC mirrors PubMed and gives the details as JSON. */
export async function fetchDetails(pmids: string[]): Promise<Paper[]> {
  const papers: Paper[] = []
  for (const chunk of chunks(pmids, 50)) {
    papers.push(...await europePMC(`(${chunk.map((id) => `EXT_ID:${id}`).join(' OR ')}) AND SRC:MED`, 100))
  }
  return papers
}

export async function europePMC(query: string, pageSize: number, sort?: string): Promise<Paper[]> {
  const answer = await request(withQuery(EUROPE_PMC, { query, format: 'json', resultType: 'core', pageSize, ...(sort && { sort }) }), 'Europe PMC')
  return ((JSON.parse(answer).resultList?.result ?? []) as EuropePMCRecord[]).flatMap((r) => paperFromEuropePMC(r) ?? [])
}

/** Every result, page by page (at most 4,000). */
export async function searchEuropePMC(query: string): Promise<Paper[]> {
  const papers: Paper[] = []
  let cursor = '*'
  for (let page = 0; page < 20; page++) {
    const answer = JSON.parse(await request(withQuery(EUROPE_PMC, { query, format: 'json', resultType: 'core', pageSize: 200, cursorMark: cursor }), 'Europe PMC'))
    const results: EuropePMCRecord[] = answer.resultList?.result ?? []
    papers.push(...results.flatMap((r) => paperFromEuropePMC(r) ?? []))
    if (results.length < 200 || !answer.nextCursorMark || answer.nextCursorMark === cursor) break
    cursor = answer.nextCursorMark
  }
  return papers
}

/** Quotes anything that isn't one plain word: unquoted, "protein-protein" is searched as just "protein". */
export const quoted = (word: string) => /^[\p{L}\p{M}\p{N}*]*$/u.test(word) ? word : `"${word}"`

/** bioRxiv or medRxiv preprints posted in the window. */
export async function searchPreprints(keywords: string[], window: DateWindow, server: 'biorxiv' | 'medrxiv'): Promise<Paper[]> {
  if (!keywords.length) return []
  const words = keywords.map((k) => quoted(k.replaceAll('"', ''))).join(' OR ')
  const found = await europePMC(`TITLE_ABS:(${words}) AND SRC:PPR AND PUBLISHER:"${JOURNALS[server].name}" AND FIRST_PDATE:[${isoDay(window.from)} TO ${isoDay(window.to)}]`, 200)
  return uniqueBy(found.filter((p) => p.journal === server), (p) => p.id)
}

export interface EuropePMCRecord {
  title?: string
  pmid?: string
  pmcid?: string
  source?: string
  doi?: string
  pubTypeList?: { pubType?: string[] }
  authorList?: { author?: { firstName?: string; lastName?: string; fullName?: string; collectiveName?: string; initials?: string; authorId?: { type?: string; value?: string } }[] }
  journalInfo?: { journal?: { medlineAbbreviation?: string; isoabbreviation?: string } }
  bookOrReportDetails?: { publisher?: string }
  abstractText?: string
  firstPublicationDate?: string
  firstIndexDate?: string
  isOpenAccess?: string
}

export const isNotice = (types: string[]) => types.some((t) => /erratum|retraction/i.test(t))

export function paperFromEuropePMC(r: EuropePMCRecord): Paper | undefined {
  const doi = r.doi?.toLowerCase()
  const types = r.pubTypeList?.pubType ?? []
  // Preprints have no PMID, so they go by DOI.
  if (r.title === undefined || (!r.pmid && !(r.source === 'PPR' && doi)) || isNotice(types)) return undefined
  const server = r.bookOrReportDetails?.publisher?.toLowerCase().includes('medrxiv') ? 'medrxiv' : 'biorxiv'
  const authors = r.authorList?.author ?? []
  return {
    id: r.pmid ? `pmid-${r.pmid}` : `${server}-${doi!.slice(doi!.indexOf('/') + 1)}`,
    journal: r.pmid ? 'pubmed' : server,
    title: htmlText(r.title).replace(/\.$/, ''),
    authors: authors.flatMap((a) => (a.firstName !== undefined && a.lastName !== undefined ? `${a.firstName} ${a.lastName}` : a.fullName ?? a.collectiveName) ?? []),
    firstAuthorFamily: authors[0]?.lastName,
    authorDetails: authors.map((a): AuthorName => ({
      given: a.firstName ?? '', family: a.lastName ?? a.collectiveName ?? '', initials: a.initials,
      orcid: a.authorId?.type === 'ORCID' ? a.authorId.value : undefined,
    })),
    date: r.firstPublicationDate ?? '',
    isOpenAccess: !r.pmid || r.isOpenAccess === 'Y',
    crossrefAbstract: htmlText(r.abstractText ?? '') || undefined,
    feedType: types.join('|'),
    journalName: r.pmid ? r.journalInfo?.journal?.medlineAbbreviation ?? r.journalInfo?.journal?.isoabbreviation : JOURNALS[server].name,
    storedDOI: doi,
    pmcid: r.pmcid,
    indexed: r.firstIndexDate,
  }
}

// MARK: arXiv

/** Preprints submitted in the window. */
export async function searchArXiv(keywords: string[], window: DateWindow): Promise<Paper[]> {
  const terms = keywords.map((k) => k.replaceAll('"', '').replace(/[()]/g, ' ').trim()).filter(Boolean).map((k) => `ti:${quoted(k)} OR abs:${quoted(k)}`)
  if (!terms.length) return []
  return parseArXiv(await request(withQuery(ARXIV, {
    search_query: `(${terms.join(' OR ')}) AND submittedDate:[${isoDay(window.from, '')}0000 TO ${isoDay(window.to, '')}2359]`,
    start: 0, max_results: 200, sortBy: 'submittedDate', sortOrder: 'descending',
  }), 'arXiv'))
}

const squeeze = (s: string) => s.trim().split(/\s+/).join(' ')

export function parseArXiv(xml: string): Paper[] {
  interface Entry { id: string; title: string; summary: string; published: string; name: string[]; journal_ref: string; category?: string }
  const entries: Entry[] = []
  let entry: Entry | undefined
  let text = ''
  walkXml(xml, {
    start(name, attributes) {
      text = ''
      if (name === 'entry') entry = { id: '', title: '', summary: '', published: '', name: [], journal_ref: '' }
      if (name === 'primary_category' && entry) entry.category = attributes.term
    },
    text(t) { text += t },
    end(name) {
      if (!entry) return
      if (name === 'entry') { entries.push(entry); entry = undefined }
      else if (name === 'name') entry.name.push(text.trim())
      else if (name === 'id' || name === 'title' || name === 'summary' || name === 'published' || name === 'journal_ref') entry[name] ||= text.trim()
      text = ''
    },
  })
  return uniqueBy(entries.flatMap((e): Paper[] => {
    // Without the version, so later versions are the same paper.
    const id = /\/abs\/(.+?)(?:v\d+)?$/.exec(e.id)?.[1]
    if (!id || !e.title) return []
    return [{
      id: `arxiv-${id.replaceAll('/', '_')}`,
      journal: 'arxiv',
      title: squeeze(e.title),
      authors: e.name,
      firstAuthorFamily: e.name[0]?.split(' ').filter(Boolean).at(-1),
      date: e.published.slice(0, 10),
      isOpenAccess: false,   // free to read, but its default licence doesn't allow passing the PDF on
      crossrefAbstract: squeeze(e.summary),
      feedType: e.category ? `Preprint · ${e.category}` : 'Preprint',
      feedSummary: e.journal_ref ? `Published as: ${e.journal_ref}` : undefined,
      storedDOI: `10.48550/arXiv.${id}`,
    }]
  }), (p) => p.id)
}
