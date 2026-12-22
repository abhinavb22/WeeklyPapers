// Finding people's papers and ORCID iDs. Ported from PubMedClient, OpenAlexClient and ORCIDClient in App/Sources.swift, and loadPeople in App/Library.swift.
import { chunks, request, withQuery, type SourceError } from './http'
import type { Paper } from './papers'
import { letters, paperKeys, PEOPLE_RANGES, sameOrcid, wrote, type Person } from './people'
import { addDays, isoDay, type DateWindow } from './schedule'
import { activePubMedJournals, type Settings } from './settings'
import { fetchDetails, searchEuropePMC, searchPubMedIds } from './topicSearch'
import { uniqueBy } from './text'

/** Everything a person's papers depend on. */
export const searchKey = (p: Person, s: Settings) => JSON.stringify([p.lastName, p.firstName, p.initials, p.affiliation, p.orcid ?? '',
  s.peopleRange, p.orcid ? s.peopleOpenAlex : false, s.peopleChosenJournalsOnly && activePubMedJournals(s)])

/** The first day of the range chosen in Settings, if it has one. */
export function oldestDay({ peopleRange }: Settings, now: Date): string | undefined {
  const { days } = PEOPLE_RANGES[peopleRange]
  return days === undefined ? undefined : isoDay(addDays(now, -days))
}

/** For people without an ORCID iD. The wildcard covers middle initials. */
export function pubMedQuery(p: Person): string {
  const [last, first, affiliation] = [p.lastName, p.firstName, p.affiliation].map((s) => s.replaceAll('"', ''))
  const name = first ? `${last}, ${first}*[fau]` : `"${[last, letters(p.initials).toUpperCase()].filter(Boolean).join(' ')}"[au]`
  return affiliation ? `(${name} AND "${affiliation}"[ad])` : name
}

/**
 * window: only what was added in those days; otherwise the whole range. known: papers already here, by key, which aren't fetched again.
 * problem: OpenAlex couldn't be asked, so papers may be missing.
 */
export async function findPapers(person: Person, settings: Settings, known: Map<string, Paper>, now: Date, window?: DateWindow): Promise<{ papers: Paper[]; works: string[]; problem?: string }> {
  const journals = settings.peopleChosenJournalsOnly ? activePubMedJournals(settings) : undefined
  const oldest = oldestDay(settings, now)
  const inRange = (papers: Paper[]) => uniqueBy(papers, (p) => p.id).filter((p) => !oldest || p.date >= oldest)

  if (!person.orcid) {
    if (journals?.length === 0) return { papers: [], works: [] }
    const query = pubMedQuery(person)
    const ids = await searchPubMedIds(journals ? `(${query}) AND (${journals.map((j) => `"${j}"[ta]`).join(' OR ')})` : query, 1000,
      window ?? (oldest ? { from: new Date(`${oldest}T00:00:00`), to: now } : undefined))
    const here = ids.flatMap((id) => known.get(`pmid:${id}`) ?? [])
    const papers = [...here, ...await fetchDetails(ids.filter((id) => !known.has(`pmid:${id}`)))]
    return { papers: inRange(papers.filter((p) => wrote(person, p))), works: [] }
  }

  const since = window ? ` AND FIRST_IDATE:[${isoDay(window.from)} TO ${isoDay(window.to)}]` : oldest ? ` AND FIRST_PDATE:[${oldest} TO 3000-12-31]` : ''
  let papers = await searchEuropePMC(`AUTHORID:"${person.orcid}" AND (SRC:MED OR SRC:PPR)${since}`)
  let works: string[] = [], problem
  if (settings.peopleOpenAlex) {
    try {
      // OpenAlex can be months late with a paper.
      works = await openAlexWorks(person.orcid, window ? isoDay(addDays(window.from, -120)) : oldest)
      const got = new Set(papers.flatMap(paperKeys))
      const missing = works.filter((k) => !got.has(k))
      const wanted = missing.filter((k) => !known.has(k))
      const starting = (prefix: string) => wanted.filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length))
      papers = [...papers, ...missing.flatMap((k) => known.get(k) ?? []), ...await fetchDetails(starting('pmid:')), ...await byDoi(starting('doi:'))]
    } catch (e) {
      const { status, message } = e as SourceError
      problem = status === 429 && message.startsWith('OpenAlex') ? 'OpenAlex’s free daily limit is used up; it resets at midnight UTC' : message
    }
  }
  if (journals) {
    const wanted = new Set(journals.map((j) => j.toLowerCase()))
    papers = papers.filter((p) => p.journalName && wanted.has(p.journalName.toLowerCase()))
  }
  papers = inRange(papers)
  return { papers, works: [...new Set([...works, ...papers.flatMap(paperKeys)])], problem }
}

async function byDoi(dois: string[]): Promise<Paper[]> {
  const papers: Paper[] = []
  for (const chunk of chunks(dois, 25)) {
    papers.push(...await searchEuropePMC(`(${chunk.map((d) => `DOI:"${d.replaceAll('"', '')}"`).join(' OR ')}) AND (SRC:MED OR SRC:PPR)`))
  }
  return papers
}

/** Papers on the OpenAlex profile with this iD, which groups them by author even when the iD isn't on the paper. */
async function openAlexWorks(orcid: string, since?: string): Promise<string[]> {
  const author = await request(`https://api.openalex.org/authors/orcid:${orcid}?select=id,orcid`, 'OpenAlex').then(JSON.parse, (e: SourceError) => {
    if (e.status === 404) return undefined
    throw e
  }) as { id: string; orcid?: string } | undefined
  // For an iD it doesn't know, OpenAlex can answer with someone else.
  if (!author?.orcid || !sameOrcid(author.orcid, orcid)) return []
  const filter = `author.id:${author.id.split('/').at(-1)},type:article|review|letter|preprint${since ? `,from_publication_date:${since}` : ''}`
  const keys: string[] = []
  let cursor: string | undefined = '*'
  for (let page = 0; cursor && page < 20; page++) {
    const answer = JSON.parse(await request(withQuery('https://api.openalex.org/works', { filter, select: 'doi,ids', per_page: 200, cursor }), 'OpenAlex')) as
      { results: { doi?: string | null; ids?: { pmid?: string } }[]; meta?: { next_cursor?: string } }
    for (const { doi, ids } of answer.results) {
      if (ids?.pmid) keys.push(`pmid:${ids.pmid.split('/').at(-1)}`)
      else if (doi) keys.push(`doi:${doi.replace('https://doi.org/', '').toLowerCase()}`)
    }
    cursor = answer.results.length === 200 ? answer.meta?.next_cursor : undefined
  }
  return keys
}

// MARK: The ORCID registry (public, no key)

export interface OrcidRecord { orcid: string; name: string; employers: string[]; matchesAffiliation: boolean }
/** total: how many people have the name. pick: the only one it can be, if that's clear. */
export interface OrcidSearch { total: number; records: OrcidRecord[]; pick?: string }

const askOrcid = async (path: string) => JSON.parse(await request(`https://pub.orcid.org/v3.0/${path}`, 'ORCID', { headers: { Accept: 'application/json' } }))

/** ORCID's search can't tell a job from a degree, so the affiliation is looked for in each person's employment. */
export async function searchOrcid(person: Person): Promise<OrcidSearch> {
  const named = await orcidNames(person, '', 10)
  const word = person.affiliation.trim().toLowerCase()
  const there = word ? await orcidNames(person, word, 20).catch(() => ({ records: [] })) : { records: [] }
  const all = await Promise.all(uniqueBy([...there.records, ...named.records], (r) => r.orcid).map(async (r): Promise<OrcidRecord> => {
    const employers = await employersOf(r.orcid).catch(() => [])
    return { ...r, employers, matchesAffiliation: word !== '' && employers.some((e) => e.toLowerCase().includes(word)) }
  }))
  const matching = all.filter((r) => r.matchesAffiliation)
  const others = all.filter((r) => !r.matchesAffiliation && named.records.some((n) => n.orcid === r.orcid))
  return {
    total: named.total, records: [...matching, ...others],
    pick: named.total === 1 ? named.records[0]?.orcid : matching.length === 1 ? matching[0].orcid : undefined,
  }
}

async function orcidNames(person: Person, affiliation: string, rows: number): Promise<{ total: number; records: { orcid: string; name: string }[] }> {
  const clean = (s: string) => s.replace(/[^\p{L}\p{M} '-]/gu, '').trim()
  const first = clean(person.firstName), initial = letters(person.initials).slice(0, 1)
  const q = [`family-name:"${clean(person.lastName)}"`, first ? `given-names:"${first}"` : initial && `given-names:${initial}*`, affiliation && `affiliation-org-name:"${clean(affiliation)}"`]
  const answer = await askOrcid(`expanded-search/?${new URLSearchParams({ q: q.filter(Boolean).join(' AND '), rows: String(rows) })}`)
  const found = (answer['expanded-result'] ?? []) as Record<string, string | null>[]
  return {
    total: answer['num-found'] ?? 0,
    records: found.flatMap((r) => r['orcid-id'] ? [{ orcid: r['orcid-id'], name: [r['given-names'], r['family-names']].filter(Boolean).join(' ') }] : []),
  }
}

/** Current jobs first. */
export async function employersOf(orcid: string): Promise<string[]> {
  type Job = { organization?: { name?: string }; 'end-date'?: unknown }
  const answer = await askOrcid(`${orcid}/employments`) as { 'affiliation-group'?: { summaries?: { 'employment-summary'?: Job }[] }[] }
  const jobs = (answer['affiliation-group'] ?? []).flatMap((g) => (g.summaries ?? []).flatMap((s) => s['employment-summary'] ?? []))
  return [...new Set([...jobs.filter((j) => !j['end-date']), ...jobs.filter((j) => j['end-date'])].flatMap((j) => j.organization?.name ?? []))]
}
