/** A keyword group, e.g. "Mitochondria": mitochondri*, mtDNA. Same properties as TopicGroup in App/Models.swift. */
export interface TopicGroup {
  id: string
  name: string
  /** Separated by commas or lines; a trailing * matches any word ending. */
  keywords: string
  // Missing counts as on.
  includePubMed?: boolean
  includeBioRxiv?: boolean
  includeMedRxiv?: boolean
  includeArXiv?: boolean
  /** PubMed only in the chosen journals (on), or in every journal (off). */
  restrictPubMed?: boolean
}

export const termsOf = (topic: TopicGroup) => topic.keywords.split(/[,\r\n]/).map((t) => t.trim()).filter(Boolean)

// JavaScript's \b only knows ASCII letters; the Mac's knows every script ("β-catenin").
const WORD = String.raw`[\p{Alphabetic}\p{M}\p{Nd}\p{Pc}]`
const BOUNDARY = `(?:(?<=${WORD})(?!${WORD})|(?<!${WORD})(?=${WORD}))`

const patterns = new Map<string, RegExp | null>()

function pattern(topic: TopicGroup): RegExp | null {
  const known = patterns.get(topic.keywords)
  if (known !== undefined) return known
  const terms = termsOf(topic).map((term) => {
    const wildcard = term.endsWith('*')
    const word = (wildcard ? term.slice(0, -1) : term).replace(/[\\^$.*+?()[\]{}|/]/g, String.raw`\$&`)
    return BOUNDARY + word + (wildcard ? '' : BOUNDARY)
  })
  const made = terms.length ? new RegExp(terms.join('|'), 'iu') : null
  patterns.set(topic.keywords, made)
  return made
}

export const topicMatches = (topic: TopicGroup, text: string) => pattern(topic)?.test(text) ?? false
