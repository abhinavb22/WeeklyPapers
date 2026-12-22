// The searches of the Imports page. Ported from searchFields and searchBioRxivFields in App/Sources.swift, App/ArXiv.swift and App/PDFImport.swift.
import { request, withQuery } from './http'
import { PREPRINT_LIMIT, PUBMED_LIMIT } from './importLimits'
import { sameTitle, titleIsIn, typedArxivIds, typedDois, type ImportFields, type Reading } from './imports'
import { pmidOf, type Paper } from './papers'
import { fetchPmids, fetchPubMedRecord } from './pubmed'
import { uniqueBy } from './text'
import { ARXIV, europePMC, fetchDetails, parseArXiv, quoted, searchPubMedIds } from './topicSearch'

export type ImportSource = 'pubmed' | 'preprints' | 'arxiv'

const blank: ImportFields = { title: '', author: '', journal: '', doi: '', pmid: '' }
const clean = (s: string) => s.replace(/["[\]()]/g, ' ').trim().replace(/\s+/g, ' ')
const titleWords = (title: string) => title.match(/[\p{L}\p{M}\p{N}-]+/gu)?.filter((w) => /[\p{L}\p{N}]/u.test(w)) ?? []

/** PubMed's stopwords. It doesn't index them, and asking for one finds nothing. */
const PUBMED_IGNORES = new Set(('a about again all almost also although always among an and another any are as at be because been before being between both but by '
  + 'can could did do does done due during each either enough especially etc for found from further had has have having here how however i if in into is it its itself '
  + 'just kg km made mainly make may mg might ml mm most mostly must nearly neither no nor obtained of often on our overall perhaps pmid quite rather really regarding '
  + 'seem seen several should show showed shown shows significantly since so some such than that the their theirs them then there therefore these they this those through '
  + 'thus to upon use used using various very was we were what when which while with within without would').split(' '))

/** Every field has to match. PMIDs are looked up on their own. */
export async function searchPubMedFields({ title, author, journal, doi, pmid }: ImportFields): Promise<Paper[]> {
  let ids = [...new Set(pmid.match(/\d+/g))]
  if (!ids.length) {
    const words = titleWords(title).filter((w) => !PUBMED_IGNORES.has(w.toLowerCase())), dois = typedDois(doi)
    const parts = [
      ...words.map((w) => `${w}[ti]`),
      ...(clean(author) ? [`${clean(author)}[au]`] : []),
      ...(clean(journal) ? [`"${clean(journal)}"[jour]`] : []),
      ...(dois.length ? [`(${dois.map((d) => `${d}[doi]`).join(' OR ')})`] : []),
    ]
    if (!parts.length) return []
    ids = await searchPubMedIds(parts.join(' AND '), PUBMED_LIMIT, undefined, words.length ? 'relevance' : 'pub_date')
  }
  const found = new Map((await fetchDetails(ids)).map((p) => [pmidOf(p), p]))
  return ids.flatMap((id) => found.get(id) ?? [])
}

/** bioRxiv and medRxiv, unless another journal is asked for. */
export async function searchPreprintFields({ title, author, journal, doi }: ImportFields): Promise<Paper[]> {
  const wanted = journal.trim().toLowerCase()
  if (wanted && !/biorxiv|medrxiv/.test(wanted)) return []
  const words = titleWords(title), dois = typedDois(doi)
  const parts = [
    ...words.map((w) => `TITLE:${quoted(w)}`),
    ...(clean(author) ? [`AUTH:"${clean(author)}"`] : []),
    ...(dois.length ? [`(${dois.map((d) => `DOI:"${d.replaceAll('"', '')}"`).join(' OR ')})`] : []),
  ]
  if (!parts.length) return []
  const publisher = wanted.includes('medrxiv') ? '"medRxiv"' : wanted ? '"bioRxiv"' : '("bioRxiv" OR "medRxiv")'
  const found = await europePMC(`${parts.join(' AND ')} AND SRC:PPR AND PUBLISHER:${publisher}`, PREPRINT_LIMIT, words.length ? undefined : 'P_PDATE_D desc')
  return uniqueBy(found.filter((p) => p.journal !== 'pubmed'), (p) => p.id)
}

/** arXiv doesn't index these, and asking for one finds nothing. */
const COMMON = new Set(('a an and are as at be but by for if in into is it no not of on or such that the their then there these they this to was will with '
  + 'all you we our can do does from via using its how what').split(' '))

export async function searchArXivFields({ title, author, journal, doi }: ImportFields): Promise<Paper[]> {
  if (journal.trim() && !/arxiv/i.test(journal)) return []
  const ids = typedArxivIds(doi)
  const words = titleWords(title).filter((w) => w.length > 1 && !COMMON.has(w.toLowerCase()))
  const name = titleWords(author).join(' ')
  const parts = [...words.map((w) => `ti:${quoted(w)}`), ...(name ? [`au:${quoted(name)}`] : [])]
  if (!parts.length && !ids.length) return []
  return parseArXiv(await request(withQuery(ARXIV, {
    start: 0, max_results: PREPRINT_LIMIT,
    ...(parts.length && { search_query: parts.join(' AND ') }),
    ...(ids.length ? { id_list: ids.join(',') } : { sortBy: words.length ? 'relevance' : 'submittedDate', sortOrder: 'descending' }),
  }), 'arXiv'))
}

// MARK: Identifying a PDF

/** PubMed is asked first, as Europe PMC can take 20 seconds to find a DOI. */
export async function paperWithDoi(doi: string): Promise<Paper | undefined> {
  const ids = await searchPubMedIds(`"${doi}"[doi]`, 2).catch(() => undefined)
  const pmid = ids && ids.length < 2 ? ids[0] : (await fetchPmids([doi])).get(doi.toLowerCase())
  if (pmid) {
    const paper = await fetchPubMedRecord(pmid).catch(() => undefined) ?? (await fetchDetails([pmid]))[0]
    // PubMed matches DOIs loosely.
    if (paper && (!paper.storedDOI || paper.storedDOI.toLowerCase() === doi.toLowerCase())) return paper
  }
  // openRxiv's newer DOIs start with 10.64898.
  return /^10\.(1101|64898)\//.test(doi) ? (await searchPreprintFields({ ...blank, doi }))[0] : undefined
}

/** The paper a PDF is, or why it can't be told. A paper only counts when its title is on the PDF's first pages, so nothing is guessed. */
export async function identify(reading: Reading): Promise<{ paper: Paper } | { reason: string }> {
  if (!reading.words.size) return { reason: 'No readable text (a scanned PDF?).' }
  let failure: Error | undefined
  const tried = <T>(answer: Promise<T>) => answer.catch((e: Error) => { failure ??= e; return undefined })
  const isIt = (p: Paper) => titleIsIn(p.title, reading)

  let unknown, wrong
  for (const doi of reading.dois.filter((d) => !/^10\.48550\/arxiv\./i.test(d)).slice(0, 3)) {
    const paper = await tried(paperWithDoi(doi))
    if (paper && isIt(paper)) return { paper }
    if (paper) wrong ??= `DOI ${doi}`
    else unknown ??= doi
  }
  const ids = reading.arxivIds.slice(0, 3)
  if (ids.length) {
    const found = await tried(searchArXivFields({ ...blank, doi: ids.join(' ') }))
    const paper = found?.find(isIt)
    if (paper) return { paper }
    if (found?.length) wrong = `arXiv ${ids[0]}`
  }
  // Last, the PDF's own title, if there's a paper with the same one.
  const { title } = reading
  if (title) {
    for (const search of [searchPubMedFields, ...(ids.length ? [] : [searchArXivFields])]) {
      const paper = (await tried(search({ ...blank, title })))?.slice(0, 5).find((p) => sameTitle(p.title, title) && isIt(p))
      if (paper) return { paper }
    }
  }
  if (failure) return { reason: `${failure.message[0].toUpperCase()}${failure.message.slice(1)}, so it couldn’t be looked up. Import it again in a moment.` }
  if (wrong) return { reason: `Found ${wrong}, but that paper’s title isn’t on this PDF’s first pages.` }
  if (unknown) return { reason: `DOI ${unknown} isn’t in PubMed, bioRxiv or medRxiv (another preprint server, or a journal PubMed doesn’t cover?).` }
  return { reason: 'Couldn’t find a DOI, an arXiv id or a title that matches a PubMed, bioRxiv, medRxiv or arXiv paper.' }
}
