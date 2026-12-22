// Ported from App/Models.swift. Property names match the Swift ones, so the JSON files are the same on both.
import { JOURNALS, type JournalID } from './journals'

export interface AuthorName { given: string; family: string; initials?: string; orcid?: string }

export interface Paper {
  /** DOI suffix ("s41586-026-11231-x"), or "pmid-…", "biorxiv-…", "medrxiv-…", "arxiv-…". */
  id: string
  journal: JournalID
  title: string
  authors: string[]
  firstAuthorFamily?: string
  authorDetails?: AuthorName[]
  /** Online publication date, "2026-11-25". */
  date: string
  /** Creative Commons licence in Crossref. */
  isOpenAccess: boolean
  pages?: string
  crossrefAbstract?: string
  /** The journal's own label ("In Depth"), or PubMed's publication types separated by "|". */
  feedType?: string
  feedSummary?: string
  /** Elsevier id, used for Cell PDF links. */
  pii?: string
  /** PubMed papers: NLM abbreviation, e.g. "Mol Cell". */
  journalName?: string
  storedDOI?: string
  pmcid?: string
  pmid?: string
  /** Papers added by hand: the web page given for it. */
  link?: string
  /** The day Europe PMC first listed it. */
  indexed?: string
}

export interface Issue {
  journal: JournalID
  volume: string
  number: string
  /** "26 November 2026" */
  dateText: string
  papers: Paper[]
  tocPageURL?: string
}

/** From the Springer Nature API. */
export interface ArticleDetail { abstract: string; keywords: string[]; articleType?: string }

export interface OpenAlexInfo { type?: string; fields: Field[]; abstract?: string }

export const doiOf = (p: Paper) => p.storedDOI ?? (p.journal === 'manual' ? '' : JOURNALS[p.journal].doiPrefix + p.id)
/** Some sources leave formatting tags in titles. The stored title keeps them: file names are made from it. */
export const plainTitle = (p: Paper) => p.title.replace(/<\/?(?:i|b|em|strong|sub|sup|u|sc|scp)>/gi, '')
export const displayJournal = (p: Paper) => p.journalName ?? JOURNALS[p.journal].name
export const arxivIdOf = (p: Paper) => p.id.startsWith('arxiv-') ? p.id.slice(6).replaceAll('_', '/') : undefined
export const pmidOf = (p: Paper) => p.pmid ?? (p.id.startsWith('pmid-') ? p.id.slice(5) : undefined)

export function articleURL(p: Paper): string {
  const doi = doiOf(p)
  const { site } = JOURNALS[p.journal]
  if (p.journal === 'arxiv') return `https://arxiv.org/abs/${arxivIdOf(p) ?? p.id}`
  if (p.journal === 'manual' && p.link) return p.link
  if (site === 'nature') return `https://www.nature.com/articles/${p.id}`
  if (site === 'science') return `https://www.science.org/doi/${doi}`
  if (doi) return `https://doi.org/${doi}`
  if (p.journal === 'pubmed') return `https://pubmed.ncbi.nlm.nih.gov/${p.id.replace('pmid-', '')}/`
  return `https://scholar.google.com/scholar?q=${encodeURIComponent(p.title)}`
}

/** ASCII letters, digits and whatever else is allowed; accents dropped. */
const ascii = (s: string, allowed: RegExp) => [...s.normalize('NFD').replace(/\p{M}/gu, '')].filter((c) => allowed.test(c)).join('')

/** "Wang_2026_Cell_Mitochondrial-ATP-promotes-T-cell-differentiation.pdf", at most 60 characters of title. */
export function suggestedFileName(p: Paper): string {
  const surname = p.firstAuthorFamily ?? p.authors[0]?.split(' ').filter(Boolean).at(-1) ?? ''
  const last = ascii(surname, /[A-Za-z0-9-]/) || 'Anon'
  const year = p.date.length >= 4 ? p.date.slice(0, 4) : 'n.d.'
  const words = p.title.normalize('NFD').replace(/\p{M}/gu, '').split(/[^A-Za-z0-9]+/).filter(Boolean)
  let title = ''
  for (const word of words) {
    const next = title ? `${title}-${word}` : word
    if (next.length > 60) break
    title = next
  }
  title ||= words[0]?.slice(0, 60) ?? 'Untitled'
  const journal = ascii(p.journalName ?? JOURNALS[p.journal].short, /[A-Za-z0-9 ]/).split(' ').filter(Boolean).join('-')
  return `${last}_${year}_${journal}_${title}.pdf`
}

// MARK: Content types

export const CONTENT_TYPES = ['research', 'review', 'news', 'other'] as const
export type ContentType = (typeof CONTENT_TYPES)[number]
export const TYPE_TITLES: Record<ContentType, { title: string; singular: string }> = {
  research: { title: 'Research articles', singular: 'Article' },
  review: { title: 'Reviews', singular: 'Review' },
  news: { title: 'News', singular: 'News' },
  other: { title: 'Other', singular: 'Other' },
}

const normalize = (s = '') => s.toLowerCase().replaceAll(' and ', '&').replaceAll('and', '&').replaceAll(' ', '')

const MAGAZINE = ['editorial', 'comment', 'correspondence', 'review', 'feature', 'highlight', 'worldview', 'career', 'obituary',
  'outlook', 'news&views', 'newsviews', 'books', 'whereiwork', 'futures', 'natureindex', 'spotlight', 'toolbox', 'technology']
const PUBMED_OTHER = ['editorial', 'comment', 'letter', 'erratum', 'published erratum', 'retraction', 'biography', 'interview', 'preprint']
const OPENALEX_OTHER = ['editorial', 'letter', 'erratum', 'paratext', 'retraction', 'other']

/** By the journal's own label first, then OpenAlex's coarse type and hints specific to the journal. */
export function classify(p: Paper, springerType?: string, openAlexType?: string): ContentType {
  switch (p.journal) {
    case 'nature': {
      const t = normalize(springerType)
      if (p.id.startsWith('s')) {   // s41586-… is research content, d41586-… is the magazine
        if (t.includes('review')) return 'review'
        if (['article', 'originalpaper', 'letter', 'analysis'].includes(t)) return 'research'
        if (['perspective', 'matters', 'reply'].some((w) => t.includes(w))) return 'other'
        return openAlexType === 'review' ? 'review' : 'research'
      }
      if (t.startsWith('news') && !t.includes('news&views') && !t.includes('newsviews')) return 'news'
      if (MAGAZINE.some((w) => t.includes(w))) return 'other'
      return openAlexType === 'other' ? 'news' : 'other'
    }
    case 'science': {
      const t = normalize(p.feedType)
      if (t) {
        if (['researcharticle', 'report', 'researcharticles', 'reports'].includes(t)) return 'research'
        if (t.includes('review') && !t.includes('books')) return 'review'
        return t === 'indepth' || t === 'feature' || t.startsWith('news') || t === 'inbrief' ? 'news' : 'other'
      }
      if (openAlexType === 'review') return 'review'
      return p.crossrefAbstract && openAlexType === 'article' ? 'research' : 'other'
    }
    case 'cell': {
      const t = normalize(p.feedType)
      if (t) {
        if (['article', 'resource', 'shortarticle', 'report'].includes(t)) return 'research'
        return t.includes('review') && !t.includes('preview') ? 'review' : 'other'   // a Preview is commentary
      }
      if (openAlexType === 'review') return 'review'
      return p.pages?.includes('.e') ? 'research' : 'other'   // STAR Methods pages, "7660-7676.e11"
    }
    case 'pubmed': {
      const types = (p.feedType ?? '').toLowerCase().split('|').map((t) => t.trim())
      if (types.some((t) => t.includes('review') && !t.includes('peer'))) return 'review'
      if (types.includes('news') || types.includes('newspaper article')) return 'news'
      return types.some((t) => PUBMED_OTHER.includes(t)) ? 'other' : 'research'
    }
    case 'manual':
      return p.feedType?.toLowerCase().includes('review') ? 'review' : 'research'
    case 'biorxiv': case 'medrxiv': case 'arxiv':
      return p.title.toLowerCase().startsWith('review') ? 'review' : 'research'
    default:
      // No labels of their own. Many publishers give Crossref no abstracts, so an unknown type counts as research.
      if (openAlexType === 'review') return 'review'
      // PRL publishes research as "letter": keep those with abstracts.
      if (openAlexType && OPENALEX_OTHER.includes(openAlexType)) return openAlexType === 'letter' && p.crossrefAbstract ? 'research' : 'other'
      return JOURNALS[p.journal].site === 'nature' && !p.crossrefAbstract && !openAlexType ? 'other' : 'research'
  }
}

// MARK: Subject areas

export const FIELDS = {
  physics: 'Physics',
  chemistry: 'Chemistry',
  'materials-science': 'Materials science',
  'astronomy-and-planetary-science': 'Astronomy & planetary science',
  'mathematics-and-computing': 'Mathematics & computing',
  engineering: 'Engineering',
  'earth-and-environmental-sciences': 'Earth & environmental sciences',
  ecology: 'Ecology',
  'biological-sciences': 'Biological sciences',
  'health-sciences': 'Health sciences',
  'scientific-community-and-society': 'Scientific community & society',
}
export type Field = keyof typeof FIELDS
export const FIELD_IDS = Object.keys(FIELDS) as Field[]

const OPENALEX_FIELDS: Record<string, Field> = {
  'Physics and Astronomy': 'physics',
  Chemistry: 'chemistry', 'Chemical Engineering': 'chemistry',
  'Materials Science': 'materials-science',
  Mathematics: 'mathematics-and-computing', 'Computer Science': 'mathematics-and-computing', 'Decision Sciences': 'mathematics-and-computing',
  Engineering: 'engineering', Energy: 'engineering',
  'Earth and Planetary Sciences': 'earth-and-environmental-sciences', 'Environmental Science': 'earth-and-environmental-sciences',
  'Agricultural and Biological Sciences': 'biological-sciences', 'Biochemistry, Genetics and Molecular Biology': 'biological-sciences',
  'Immunology and Microbiology': 'biological-sciences', Neuroscience: 'biological-sciences',
  Medicine: 'health-sciences', Nursing: 'health-sciences', 'Pharmacology, Toxicology and Pharmaceutics': 'health-sciences',
  Dentistry: 'health-sciences', 'Health Professions': 'health-sciences', Veterinary: 'health-sciences',
  Psychology: 'scientific-community-and-society', 'Social Sciences': 'scientific-community-and-society',
  'Economics, Econometrics and Finance': 'scientific-community-and-society',
  'Business, Management and Accounting': 'scientific-community-and-society', 'Arts and Humanities': 'scientific-community-and-society',
}
const OPENALEX_SUBFIELDS: Record<string, Field> = {
  'Astronomy and Astrophysics': 'astronomy-and-planetary-science',
  'Ecology, Evolution, Behavior and Systematics': 'ecology', Ecology: 'ecology', 'Nature and Landscape Conservation': 'ecology',
}

export const fieldFromOpenAlex = (field: string, subfield = ''): Field | undefined => OPENALEX_SUBFIELDS[subfield] ?? OPENALEX_FIELDS[field]

/** "2 Jan 2026" */
export function shortDate(iso: string): string {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00`) : undefined
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : iso
}

/** Where the DOI button goes. */
export const doiURL = (p: Paper) => doiOf(p) ? `https://doi.org/${encodeURI(doiOf(p)).replaceAll('#', '%23').replaceAll('?', '%3F')}` : articleURL(p)

/** A draft in the mail app, as in EmailTemplate (App/EmailPaper.swift). A mail link can't carry the PDF. */
export function emailURL(p: Paper): string {
  const title = plainTitle(p)
  const body = [title, '', [displayJournal(p), shortDate(p.date)].filter(Boolean).join(' · '), doiURL(p)].join('\r\n')
  return `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`
}
