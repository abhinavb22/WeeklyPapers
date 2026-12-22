// The draft "Email" starts in the mail app. Ported from EmailTemplate in App/EmailPaper.swift.
import { displayJournal, doiOf, doiURL, plainTitle, shortDate, type Paper } from './papers'

export const DEFAULT_SUBJECT = '{title}'
export const DEFAULT_BODY = '{title}\n\n{journal} · {date}\n{link}'

/** What can stand in the subject and body, in braces. */
export const EMAIL_FIELDS = ['title', 'authors', 'first author', 'journal', 'date', 'link', 'DOI', 'abstract'] as const

export interface Wording { emailSubject: string; emailBody: string }

const MOST_AUTHORS = 20

function valuesOf(p: Paper, abstract: string): Record<string, string> {
  return {
    title: plainTitle(p),
    authors: p.authors.slice(0, MOST_AUTHORS).join(', ') + (p.authors.length > MOST_AUTHORS ? ' et al.' : ''),
    'first author': p.authors[0] ?? '',
    journal: displayJournal(p), date: shortDate(p.date), link: doiURL(p), doi: doiOf(p), abstract,
  }
}

/** Fields the paper doesn't have are left out, along with a " · " next to them. */
function fill(template: string, values: Record<string, string>): string {
  const filled = (s: string) => s.replace(/\{([a-z ]+)\}/gi, (field, name: string) => values[name.toLowerCase()] ?? field)
  return template.split(/\r?\n/)
    .map((line) => line.includes('·') ? line.split('·').map((part) => filled(part).trim()).filter(Boolean).join(' · ') : filled(line))
    .join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export function writeEmail(p: Paper, abstract: string, { emailSubject, emailBody }: Wording): { subject: string; body: string } {
  const values = valuesOf(p, abstract)
  return { subject: fill(emailSubject, values).replaceAll('\n', ' '), body: fill(emailBody, values) }
}

/** A mail link can't carry the PDF. The abstract is cut short if the link would be longer than the system takes. */
export function emailURL(p: Paper, abstract: string, wording: Wording, longest = Infinity): string {
  const letters = [...abstract]
  for (let kept = letters.length; ; kept = Math.floor(kept * 0.9)) {
    const { subject, body } = writeEmail(p, kept === letters.length ? abstract : kept ? `${letters.slice(0, kept).join('').trimEnd()}…` : '', wording)
    const url = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replaceAll('\n', '\r\n'))}`
    if (url.length <= longest || !kept) return url
  }
}
