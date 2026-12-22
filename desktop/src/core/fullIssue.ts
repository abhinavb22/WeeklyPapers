// Which paper each PDF of a Cell "Download full issue" is. Ported from App/FullIssues.swift.
import { doiOf, plainTitle, type Paper } from './papers'

/** What Cell's downloads are called: "Cell Press_20261127". */
export const isFullIssue = (name: string) => name.startsWith('Cell Press_')

/** Letters and digits only, so "SWI/SNF-associated" and "SWI-SNF-associated" agree. Others, such as β and ₂, aren't in the files' names. */
export const compactTitle = (title: string) => title.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '')

/** Shorter names could be the start of anything. */
const SHORTEST = 15

/** The files by their paper's DOI. They're named after the first 50 characters of its title. A later file wins. */
export function matchFullIssue(papers: Paper[], files: { stem: string; path: string }[]): Map<string, string> {
  const titles = new Map(papers.flatMap((p) => doiOf(p) ? [[keyOf(p), compactTitle(plainTitle(p))]] : []))
  const found = new Map<string, string>()
  for (const { stem, path } of files) {
    const start = compactTitle(stem)
    if (start.length < SHORTEST) continue
    const hits = [...titles].filter(([, title]) => title.startsWith(start))
    if (hits.length === 1) found.set(hits[0][0], path)
  }
  return found
}

export const keyOf = (p: Paper) => doiOf(p).toLowerCase()
