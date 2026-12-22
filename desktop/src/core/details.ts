// Ported from SpringerClient, OpenAlexClient and FieldFeeds in App/Sources.swift. Results are keyed by lowercased DOI.
import { chunks, request, withQuery } from './http'
import { fieldFromOpenAlex, type ArticleDetail, type Field, type OpenAlexInfo } from './papers'
import { htmlText } from './text'

// MARK: Springer Nature (Nature abstracts and article types; free key)

export async function fetchSpringer(dois: string[], apiKey: string): Promise<Map<string, ArticleDetail>> {
  const found = new Map<string, ArticleDetail>()
  for (const chunk of chunks(dois, 25)) {
    const query = `(${chunk.map((d) => `doi:"${d}"`).join(' OR ')})`
    const body = await request(withQuery('https://api.springernature.com/meta/v2/json', { q: query, p: 25, api_key: apiKey }), 'Springer Nature')
    for (const [doi, detail] of parseSpringer(JSON.parse(body))) found.set(doi, detail)
  }
  return found
}

type Json = Record<string, unknown>

/** Read loosely: the fields vary between versions and content types. */
export function parseSpringer(answer: Json): Map<string, ArticleDetail> {
  const found = new Map<string, ArticleDetail>()
  for (const r of (answer.records ?? []) as Json[]) {
    const doi = String(r.doi ?? r.identifier ?? '').replace(/^doi:/, '')
    if (!doi) continue
    const disciplines = ((r.disciplines ?? []) as Json[]).flatMap((d) => strings(d.term))
    const keywords = [...strings(r.keyword), ...strings(r.subjects), ...strings(r.subject), ...disciplines].filter((k) => !GENERIC.has(k))
    const type = strings(r.genre)[0] ?? strings(r.articleType)[0]
    found.set(doi.toLowerCase(), {
      abstract: htmlText(flatten(r.abstract).join(' ')),
      keywords: [...new Set(keywords)],
      articleType: type && (READABLE[type] ?? type.replace(/([a-z])([A-Z])/g, '$1 $2')),
    })
  }
  return found
}

const GENERIC = new Set(['Science', 'Humanities and Social Sciences', 'multidisciplinary', 'Science, Humanities and Social Sciences, multidisciplinary'])
const READABLE: Record<string, string> = {
  OriginalPaper: 'Article', ReviewPaper: 'Review', BriefCommunication: 'Brief Communication', EditorialNotes: 'Editorial', NewsAndViews: 'News & Views',
}

const strings = (value: unknown): string[] => [value].flat().filter((v): v is string => typeof v === 'string')

/** An abstract is a string or nested {h1, p} objects; headings are dropped. */
function flatten(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(flatten)
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).filter(([k]) => k !== 'h1' && k !== 'title').sort(([a], [b]) => a < b ? -1 : 1).flatMap(([, v]) => flatten(v))
}

// MARK: OpenAlex (coarse types, subject areas, open abstracts)

interface OpenAlexWork {
  doi?: string | null
  type?: string | null
  topics?: { field?: { display_name?: string }; subfield?: { display_name?: string } }[] | null
  abstract_inverted_index?: Record<string, number[]> | null
}

export async function fetchOpenAlex(dois: string[]): Promise<Map<string, OpenAlexInfo>> {
  const found = new Map<string, OpenAlexInfo>()
  for (const chunk of chunks(dois, 50)) {
    const body = await request(withQuery('https://api.openalex.org/works', {
      filter: `doi:${chunk.map((d) => `https://doi.org/${d}`).join('|')}`, select: 'doi,type,topics,abstract_inverted_index', per_page: 50,
    }), 'OpenAlex')
    for (const work of JSON.parse(body).results as OpenAlexWork[]) {
      if (work.doi) found.set(work.doi.replace('https://doi.org/', '').toLowerCase(), openAlexInfo(work))
    }
  }
  return found
}

export function openAlexInfo(work: OpenAlexWork): OpenAlexInfo {
  const fields = (work.topics ?? []).flatMap((t) => fieldFromOpenAlex(t.field?.display_name ?? '', t.subfield?.display_name) ?? [])
  // Stored as word → positions.
  const words = Object.entries(work.abstract_inverted_index ?? {}).flatMap(([word, at]) => at.map((i) => ({ word, i })))
  return {
    type: work.type ?? undefined,
    fields: [...new Set(fields)],
    abstract: words.sort((a, b) => a.i - b.i).map((w) => w.word).join(' ') || undefined,
  }
}

// MARK: Nature's subject feeds

/** Ids of the articles in a subject's feed. */
export async function fetchFieldMembers(field: Field): Promise<string[]> {
  const feed = await request(`https://www.nature.com/subjects/${field}/nature.rss`, 'Nature RSS')
  return [...new Set([...feed.matchAll(/nature\.com\/articles\/([a-z0-9-]+)/g)].map((m) => m[1]))]
}
