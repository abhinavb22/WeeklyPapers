// A paper's supplementary files: Papers/<name of its PDF>_Supplementary/, with files and folders of any kind. Ported from
// App/Supplementary.swift and App/PaperDrop.swift.
import type { PdfAbout } from '../pdf/types'
import { readingOf, titleIsIn } from './imports'
import { doiOf, type Paper } from './papers'

export interface SupplementFile { name: string; folder: boolean; /** Of a file, in bytes. */ size?: number }

export const isPdfName = (name: string) => /\.pdf$/i.test(name)
export const opensHere = (file: SupplementFile) => !file.folder && isPdfName(file.name)
const withoutExtension = (name: string) => name.replace(/(?<=.)\.[^.]*$/, '')

const natural = new Intl.Collator(undefined, { numeric: true })
export const byName = (files: SupplementFile[]) => [...files].sort((a, b) => natural.compare(a.name, b.name))

/** Before a page number quoted from one, so it isn't taken for the paper's page. */
export const pagePrefix = (files: SupplementFile[], name: string) => files.filter(opensHere).length > 1 ? `Suppl. ${withoutExtension(name)}` : 'Suppl.'

/** "data 2.csv" when there's a "data.csv". Upper and lower case count as the same, as on Macs and Windows. */
export function freeName(name: string, taken: string[]): string {
  const known = new Set(taken.map((t) => t.normalize().toLowerCase()))
  const base = withoutExtension(name), extension = name.slice(base.length)
  let free = name
  for (let n = 2; known.has(free.normalize().toLowerCase()); n++) free = `${base} ${n}${extension}`
  return free
}

/** Whether a PDF's first pages have the paper's DOI or title. Undefined when they have no text to tell by. */
export function looksLikeMain(p: Paper, about: PdfAbout): boolean | undefined {
  const reading = readingOf(about, '')
  if (!reading.words.size) return undefined
  const doi = doiOf(p).toLowerCase()
  return (doi !== '' && reading.dois.some((d) => d.toLowerCase() === doi)) || titleIsIn(p.title.replace(/<[^>]*>/g, ''), reading)
}
