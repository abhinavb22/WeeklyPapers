// Single papers straight from PubMed. Ported from App/PubMedXML.swift.
import { chunks, request, withQuery } from './http'
import type { AuthorName, Paper } from './papers'
import { htmlText, walkXml } from './text'
import { EUROPE_PMC, isNotice } from './topicSearch'

export async function fetchPubMedRecord(pmid: string): Promise<Paper | undefined> {
  return parsePubMed(await request(withQuery('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi', {
    db: 'pubmed', id: pmid, retmode: 'xml', tool: 'WeeklyPapers',
  }), 'PubMed'))[0]
}

/** Lowercased DOI → PMID. Papers not in PubMed yet are left out. */
export async function fetchPmids(dois: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  for (const chunk of chunks(dois, 25)) {
    const answer = JSON.parse(await request(withQuery(EUROPE_PMC, {
      query: chunk.map((d) => `DOI:"${d}"`).join(' OR '), format: 'json', resultType: 'lite', pageSize: 100,
    }), 'Europe PMC'))
    for (const r of answer.resultList?.result ?? []) if (r.pmid && r.doi) found.set(r.doi.toLowerCase(), r.pmid)
  }
  return found
}

interface Author { last: string; fore: string; initials: string; collective: string; orcid?: string }
interface PubMedRecord {
  pmid: string; title: string; abstract: string[]; authors: Author[]; types: string[]
  doi?: string; pmcid?: string; journal?: string; isoJournal?: string
  articleDate: string[]; pubDate: string[]; medlineDate?: string
}

export function parsePubMed(xml: string): Paper[] {
  const records: PubMedRecord[] = []
  let record: PubMedRecord | undefined
  let author: Author | undefined
  let attributes: Record<string, string> = {}
  let text = ''
  /** The title or abstract being read. Tags inside it (<i>, <sub>, …) are only formatting. */
  let prose: string | undefined
  const path: string[] = []

  walkXml(xml, {
    start(name, a) {
      path.push(name)
      if (prose) return
      attributes = a
      text = ''
      if (name === 'PubmedArticle') record = { pmid: '', title: '', abstract: [], authors: [], types: [], articleDate: [], pubDate: [] }
      if (name === 'Author' && path.includes('AuthorList')) author = { last: '', fore: '', initials: '', collective: '' }
      if (name === 'ArticleTitle' || name === 'AbstractText') prose = name
      if (name === 'AbstractText' && a.Label) text = `${a.Label.toLowerCase().replace(/(?<!\p{L})\p{L}/gu, (c) => c.toUpperCase())}: `
    },
    text(t) { text += t },
    end(name) {
      path.pop()
      if (prose && prose !== name) return
      prose = undefined
      const value = text.trim()
      const parent = path.at(-1)
      const ending = attributes
      text = ''
      attributes = {}
      if (!record) return
      switch (name) {
        case 'PMID': if (parent === 'MedlineCitation') record.pmid = value; break
        case 'ArticleTitle': record.title = value; break
        case 'AbstractText': if (value) record.abstract.push(value); break
        case 'LastName': if (author) author.last = value; break
        case 'ForeName': if (author) author.fore = value; break
        case 'Initials': if (author) author.initials = value; break
        case 'CollectiveName': if (author) author.collective = value; break
        case 'Identifier': if (author && ending.Source === 'ORCID') author.orcid = value.replace(/^https?:\/\/orcid\.org\//, ''); break
        case 'Author': if (author) { record.authors.push(author); author = undefined } break
        case 'PublicationType': record.types.push(value); break
        case 'MedlineTA': record.journal = value; break
        case 'ISOAbbreviation': record.isoJournal = value; break
        case 'ELocationID': if (ending.EIdType === 'doi') record.doi ??= value.toLowerCase(); break
        case 'ArticleId':   // the reference list has these too
          if (parent !== 'ArticleIdList' || path.at(-2) !== 'PubmedData') break
          if (ending.IdType === 'doi') record.doi ??= value.toLowerCase()
          if (ending.IdType === 'pmc') record.pmcid = value
          break
        case 'Year': case 'Month': case 'Day':
          if (parent === 'ArticleDate') record.articleDate.push(value)
          if (parent === 'PubDate') record.pubDate.push(value)
          break
        case 'MedlineDate': if (parent === 'PubDate') record.medlineDate = value; break
        case 'PubmedArticle': records.push(record); record = undefined; break
      }
    },
  })
  return records.flatMap((r) => toPaper(r) ?? [])
}

function toPaper(r: PubMedRecord): Paper | undefined {
  if (!r.pmid || !r.title || isNotice(r.types)) return undefined
  return {
    id: `pmid-${r.pmid}`,
    journal: 'pubmed',
    title: htmlText(r.title).replace(/\.$/, ''),
    authors: r.authors.map((a) => a.collective || [a.fore, a.last].filter(Boolean).join(' ')),
    firstAuthorFamily: r.authors[0] && (r.authors[0].last || r.authors[0].collective),
    authorDetails: r.authors.map((a): AuthorName => ({ given: a.fore, family: a.last || a.collective, initials: a.initials || undefined, orcid: a.orcid })),
    date: isoDate(r.articleDate) ?? isoDate(r.pubDate) ?? r.medlineDate?.slice(0, 4) ?? '',
    isOpenAccess: false,   // PubMed doesn't say
    crossrefAbstract: htmlText(r.abstract.join('\n\n')) || undefined,
    feedType: r.types.join('|'),
    journalName: r.journal ?? r.isoJournal,
    storedDOI: r.doi,
    pmcid: r.pmcid,
  }
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** ["2022", "Jul", "30"] → "2022-07-30"; the month and day may be missing. */
function isoDate([year, month, day]: string[]): string | undefined {
  if (year?.length !== 4) return undefined
  const m = month && (Number(month) || MONTHS.indexOf(month.slice(0, 3).toLowerCase()) + 1)
  if (!m) return year
  return [year, String(m).padStart(2, '0'), ...(Number(day) ? [day.padStart(2, '0')] : [])].join('-')
}
