// Where a paper's PDF is and how to get it. Ported from App/Models.swift, Library.swift and AppSettings.swift.
import { JOURNALS } from './journals'
import { arxivIdOf, articleURL, doiOf, pmidOf, type Paper } from './papers'

/** Free to fetch, or behind a sign-in the built-in browser can show. Every other site only works in the user's own browser. */
export const opensInBrowser = (p: Paper) => JOURNALS[p.journal].site !== 'nature' && p.journal !== 'arxiv'

export function pdfURL(p: Paper): string {
  const article = articleURL(p)
  if (p.journal === 'arxiv') return `https://arxiv.org/pdf/${arxivIdOf(p) ?? p.id}`
  switch (JOURNALS[p.journal].site) {
    case 'nature': return `${article}.pdf`
    case 'science': return `https://www.science.org/doi/pdf/${doiOf(p)}`
    case 'cellPress': return p.pii ? `https://www.cell.com/action/showPdf?pii=${encodeURIComponent(p.pii)}` : article
    default: return article   // its page, where the PDF is a click away
  }
}

const isWeb = (url: string) => /^https?:\/\//i.test(url) && URL.canParse(url)

/** Through the library, if there is one. */
export function proxied(url: string, proxyPrefix: string): string {
  const prefix = proxyPrefix.trim()
  const through = prefix + (/url=|=$/.test(prefix) ? encodeURI(url) : url)
  return prefix && isWeb(through) ? through : url
}

/** Straight there for open access, through the library otherwise. PubMed papers may need it either way. */
export function pdfRequestURL(p: Paper, proxyPrefix: string): string {
  const direct = p.journal === 'arxiv' || (p.isOpenAccess && p.journal !== 'pubmed')
  return direct ? pdfURL(p) : proxied(pdfURL(p), proxyPrefix)
}

/** Whether a file in Downloads is named after the paper. */
export function isNamedAfter(p: Paper, fileName: string): boolean {
  const compact = (s: string) => s.toUpperCase().replace(/[^\p{L}\p{N}]/gu, '')
  const suffix = p.storedDOI?.split('/').at(-1)
  const keys = [p.pii ?? p.pmcid ?? arxivIdOf(p) ?? suffix ?? p.id]
  if (p.journal === 'pubmed') keys.push(p.pmcid ?? '', suffix ?? '', pmidOf(p) ?? '')
  const name = compact(fileName)
  return keys.map(compact).some((key) => key.length >= 6 && name.includes(key))   // short ones would match anything
}

const PICKED_UP = 'it’s picked up from your Downloads folder, or drop it on this window.'

/** Why the PDF opens in the user's own browser. */
export function browserReason(p: Paper): string {
  const { name } = JOURNALS[p.journal]
  switch (p.journal) {
    case 'science': return 'Science asks you to confirm you’re a person before showing PDFs, which only works in your regular browser. Your saved logins work there too.'
    case 'cell': return 'Cell’s site only works in your regular browser, where your saved logins work too.'
    case 'pubmed': return `This paper is from PubMed, so the journal’s page has opened in your regular browser (through your library if you’ve set one). Download the PDF there: ${PICKED_UP}`
    case 'manual': return `This paper was added without a PDF, so its link has opened in your regular browser. Download the PDF there: ${PICKED_UP}`
    case 'biorxiv': case 'medrxiv': return `${name} checks that you’re a person before giving out PDFs, so the preprint has opened in your regular browser. Click Download PDF there: ${PICKED_UP}`
    case 'arxiv': return `arXiv didn’t give the PDF, so it has opened in your regular browser. Download it there: ${PICKED_UP}`
    default: return `${name}’s site works best in your regular browser, where your own and your library’s sign-ins work, so the paper has opened there. Download the PDF there: ${PICKED_UP}`
  }
}
