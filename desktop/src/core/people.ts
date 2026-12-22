// Researchers to follow. Ported from Person in App/Models.swift. What goes online is in peopleSearch.ts.
import { doiOf, pmidOf, type AuthorName, type Paper } from './papers'

/** Property names match the Swift ones. Matched only by ORCID iD when there is one, otherwise by surname and first name (or initials). */
export interface Person {
  id: string
  lastName: string
  firstName: string
  /** "VK" */
  initials: string
  /** Narrows the PubMed search, e.g. "Broad". */
  affiliation: string
  orcid?: string
  orcidInstitution?: string
}

/** days: undefined for no limit. */
export const PEOPLE_RANGES = {
  everything: { title: 'Everything', days: undefined },
  months3: { title: 'Last 3 months', days: 92 },
  year1: { title: 'Last year', days: 365 },
  years5: { title: 'Last 5 years', days: 5 * 365 + 1 },
  years10: { title: 'Last 10 years', days: 10 * 365 + 3 },
}
export type PeopleRange = keyof typeof PEOPLE_RANGES

export const personName = (p: Person) => [p.firstName || p.initials, p.lastName].filter(Boolean).join(' ')
/** A–Z by first name, as lists show them. */
export const byFirstName = (people: Person[]) => [...people].sort((a, b) => personName(a).localeCompare(personName(b)))

/** Letters only: "Gómez-Banoy" → "gomezbanoy", "V. K." → "vk". */
export const letters = (s: string) => s.normalize('NFD').replace(/\P{L}/gu, '').toLowerCase()
const initialsOf = (given: string) => given.split(/[ .-]/).map((part) => part.slice(0, 1)).join('')
const orcidDigits = (s: string) => s.toUpperCase().replace(/[^0-9X]/g, '')
export const sameOrcid = (a: string, b: string) => orcidDigits(a) === orcidDigits(b)

export function isAuthor(person: Person, author: AuthorName): boolean {
  // An author without an iD could be a namesake, so for someone with one the name alone isn't enough.
  if (person.orcid) return author.orcid !== undefined && sameOrcid(person.orcid, author.orcid)
  const surname = letters(person.lastName)
  if (!surname || letters(author.family) !== surname) return false
  if (person.firstName) {
    const wanted = letters(person.firstName.split(' ')[0])
    const theirs = letters(author.given.split(/[ .]/).find(Boolean) ?? '')
    return theirs.length > 1 ? theirs === wanted : theirs !== '' && wanted.startsWith(theirs)   // the paper may only give an initial
  }
  return letters(author.initials ?? initialsOf(author.given)).startsWith(letters(person.initials))
}

const authorsOf = (p: Paper): AuthorName[] => p.authorDetails ?? p.authors.map((name) => {
  const parts = name.split(' ')
  return { family: parts.pop()!, given: parts.join(' ') }
})

export const wrote = (person: Person, p: Paper) => authorsOf(p).some((a) => isAuthor(person, a))

/** What a paper is known by in different sources: "pmid:…", "doi:…". */
export function paperKeys(p: Paper): string[] {
  const pmid = pmidOf(p), doi = doiOf(p).toLowerCase()
  return [...(pmid ? [`pmid:${pmid}`] : []), ...(doi ? [`doi:${doi}`] : [])]
}

/** What was found for one person. */
export interface PersonPapers {
  /** The search it came from (searchKey). Another one means everything has to be fetched again. */
  for: string
  /** Paper ids. */
  papers: string[]
  /** Keys of every paper known to be theirs, even when the iD isn't on it. Only for people with an ORCID iD. */
  works: string[]
  /** When this last worked, in ms. */
  fetched: number
  /** The last try, if it failed. */
  tried?: { for: string; at: number }
}
export interface PeopleData { papers: Paper[]; found: Record<string, PersonPapers> }

/** Tells which followed people wrote a paper (their ids). Remembers its answers, as lists ask about every paper each time they change. */
export function authorFinder(people: Person[], found: PeopleData['found']): (p: Paper) => string[] {
  const known = new WeakMap<Paper, string[]>()
  const theirs = people.map((person) => ({ person, works: new Set(person.orcid ? found[person.id]?.works : []) }))
  return (p) => {
    let ids = known.get(p)
    if (!ids) {
      const keys = paperKeys(p)
      ids = theirs.filter(({ person, works }) => keys.some((k) => works.has(k)) || wrote(person, p)).map(({ person }) => person.id)
      known.set(p, ids)
    }
    return ids
  }
}

/** Accepts "0000-0001-9924-642X", the same without dashes, or an orcid.org link. Undefined unless its check digit is right (ISO 7064 11,2). */
export function validOrcid(input: string): string | undefined {
  const digits = orcidDigits(input.replace(/^.*orcid\.org/i, ''))
  if (!/^\d{15}[\dX]$/.test(digits)) return undefined
  const total = digits.slice(0, 15).split('').reduce((sum, d) => (sum + Number(d)) * 2, 0)
  const check = (12 - total % 11) % 11
  return digits[15] === (check === 10 ? 'X' : String(check)) ? digits.match(/.{4}/g)!.join('-') : undefined
}
