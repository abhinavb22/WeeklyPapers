/** What the page says about its paper, in the tags journals add for reference managers. Runs in the page, so it can't use anything outside itself. */
export function readPage() {
  const tags = (...names) => names.flatMap((name) => [...document.querySelectorAll(`meta[name="${name}" i], meta[property="${name}" i]`)].map((tag) => tag.content.trim()))
  const dois = tags('citation_doi', 'prism.doi', 'bepress_citation_doi', 'dc.identifier.doi', 'dc.identifier').map((text) => /10\.\d{4,9}\/[^\s"<>]+/.exec(text)?.[0])
  return { doi: dois.find(Boolean), pmid: tags('citation_pmid')[0], arxiv: tags('citation_arxiv_id')[0], title: tags('citation_title')[0] || document.title }
}

/** The link that hands a paper to the app. page: from readPage, if the page could be read. */
export function appLink(url, page = {}) {
  const fields = {
    doi: page.doi,
    pmid: page.pmid || /^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/.exec(url)?.[1],
    arxiv: page.arxiv || /^https?:\/\/(?:[\w-]+\.)?arxiv\.org\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})/i.exec(url)?.[1],
    title: page.title?.slice(0, 300),
    url,
  }
  // Not URLSearchParams, which writes spaces as "+": the Mac app would show them.
  return 'weeklypapers://add?' + Object.entries(fields).filter(([, value]) => value).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&')
}
