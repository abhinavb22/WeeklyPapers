import { setTimeout as sleep } from 'node:timers/promises'

export class SourceError extends Error {
  /** Of the HTTP answer, if there was one. */
  status?: number
}

const USER_AGENT = 'WeeklyPapers/1.0 (desktop)'

/** Sends one request at a time to a service, with a pause between them. */
export class Limiter {
  private last: Promise<unknown> = Promise.resolve()
  private nextSlot = 0
  constructor(private gap: number) {}

  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.last.then(async () => {
      await sleep(Math.max(0, this.nextSlot - Date.now()))
      this.nextSlot = Date.now() + this.gap
      return task()
    })
    this.last = result.catch(() => {})
    return result
  }
}

/** PubMed allows 3 requests a second without a key. */
export const ncbi = new Limiter(400)
/** Crossref answers simultaneous requests with 429. */
const crossref = new Limiter(200)
/** OpenAlex allows a few requests a second. */
const openAlex = new Limiter(300)
/** arXiv asks for one request every three seconds. */
const arxiv = new Limiter(3000)

const LIMITERS: Record<string, Limiter> = { 'doi.org': new Limiter(150), Crossref: crossref, PubMed: ncbi, OpenAlex: openAlex, arXiv: arxiv }

type Fetch = (url: string, init?: RequestInit) => Promise<Response>
let fetcher: Fetch = (url, init) => fetch(url, init)
/** The app uses Electron's, which follows the system's proxy settings; tests use saved responses. */
export const setFetch = (f: Fetch) => { fetcher = f }

const DROPPED = /TIMED_OUT|TIMEOUT|CONNECTION_(RESET|CLOSED|ABORTED)|ECONNRESET|NETWORK_CHANGED|aborted due to timeout/i

/** Returns the body. Temporary server errors are retried up to 3 times (after 1, 2 and 4 s), dropped connections twice. */
export async function request(url: string, source: string, init: RequestInit = {}): Promise<string> {
  const send = () => fetcher(url, { ...init, headers: { 'User-Agent': USER_AGENT, ...init.headers }, signal: init.signal ?? AbortSignal.timeout(60_000) })
    .then(async (r) => ({ status: r.status, body: await r.text() }))
  const limited = () => LIMITERS[source]?.run(send) ?? send()
  for (let attempt = 0; ; attempt++) {
    let answer
    try {
      answer = await limited()
    } catch (e) {
      const reason = `${(e as Error).message} ${((e as Error).cause as Error | undefined)?.message ?? ''}`
      if (attempt < 2 && DROPPED.test(reason)) { await sleep(2000); continue }
      throw new SourceError(DROPPED.test(reason) ? `${source} took too long to answer` : `couldn’t connect to ${source}`, { cause: e })
    }
    const { status, body } = answer
    if (status === 200) return body
    if (source === 'Springer Nature') {
      if (status === 401 || status === 403) throw new SourceError('Springer Nature rejected the API key. Check it in Settings.')
      // Its 429 means the day's quota is used up.
      if (status === 429) throw new SourceError('Springer Nature’s daily limit for this key was reached. Abstracts will load later.')
    }
    // arXiv blocks for longer when asked again; the next check tries it.
    if (attempt === 3 || source === 'arXiv' || ![429, 500, 502, 503, 504].includes(status)) throw Object.assign(new SourceError(`${source} returned HTTP ${status}`), { status })
    await sleep(1000 * 2 ** attempt)
  }
}

export function withQuery(base: string, query: Record<string, string | number>): string {
  const url = new URL(base)
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value))
  return url.href
}

export function chunks<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))
}
