// Fetches PDFs from the sites that give them to an app, each only once at a time: for the reader, for Save File, and
// open-access ones without asking (startAutoDownloads in App/Library.swift).
import type { Paper } from '../core/papers'
import { pdfRequestURL } from '../core/pdfs'
import type { Fetched } from './fetched'
import type { Publishers } from './publishers'

const HOUR = 3_600_000

export class Downloads {
  onChange = () => {}
  /** How many are still to be fetched without asking. */
  left?: number
  private fetching = new Map<string, Promise<boolean>>()
  /** By paper id: when to try again after a failure. */
  private later = new Map<string, number>()

  constructor(private fetched: Pick<Fetched, 'file' | 'has' | 'add'>, private publishers: Pick<Publishers, 'fetchPdf'>, private proxyPrefix: () => string, private wanted: () => Paper[]) {}

  /** Whether the PDF is here now. If not, the site wants a sign-in. */
  fetch(paper: Paper): Promise<boolean> {
    const file = this.fetched.file(paper)
    const already = this.fetching.get(file)
    if (already) return already
    const fetching = this.load(paper).finally(() => this.fetching.delete(file))
    this.fetching.set(file, fetching)
    return fetching
  }

  private async load(paper: Paper): Promise<boolean> {
    if (this.fetched.has(paper)) return true
    const pdf = await this.publishers.fetchPdf(pdfRequestURL(paper, this.proxyPrefix()))
    // One dropped on the reader meanwhile may have marks.
    if (pdf && !this.fetched.has(paper)) await this.fetched.add(paper, pdf)
    return this.fetched.has(paper)
  }

  /** One after another. What's wanted is asked again each time, as settings may change meanwhile. */
  async start() {
    if (this.left !== undefined) return
    this.left = 0
    try {
      for (;;) {
        const now = Date.now()
        const papers = this.wanted().filter((p) => !this.fetched.has(p) && (this.later.get(p.id) ?? 0) <= now)
        if (!papers.length) break
        this.left = papers.length
        this.onChange()
        const [paper] = papers
        // A page instead of a PDF won't change soon; anything else may be the connection.
        const again = await this.fetch(paper).then((worked) => worked ? undefined : Infinity, () => Date.now() + HOUR)
        if (again) this.later.set(paper.id, again)
      }
    } finally {
      const shown = this.left > 0
      this.left = undefined
      if (shown) this.onChange()
    }
  }
}
