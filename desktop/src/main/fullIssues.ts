// Cell lets subscribers download a whole issue as a ZIP with a PDF per paper. That happens in the user's own browser; the PDFs are then
// taken from Downloads and kept for 30 days, so those papers open directly. Ported from App/FullIssues.swift.
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { isFullIssue, keyOf, matchFullIssue } from '../core/fullIssue'
import type { Paper } from '../core/papers'
import { isoDay } from '../core/schedule'
import { unzipPdfs } from './unzip'

const DAY = 86_400_000
const KEEP_FOR = 30 * DAY
export const WATCH_FOR = 5 * 60_000
const ARRIVING = 'arriving'
const isPdf = (name: string) => /\.pdf$/i.test(name) && !name.startsWith('.')

interface Bundle { folder: string; name: string; pdfs: number; bytes: number; /** When it's deleted. */ until: number }
export interface FullIssuesView {
  /** Downloads is watched until then. */
  watching?: number
  bundles: Omit<Bundle, 'folder'>[]
  /** Papers of the current issue: all, and those in a bundle. */
  papers: number
  here: number
  problem?: string
}

export class FullIssues {
  onChange = () => {}
  /** One was taken in. */
  onArrived = () => {}
  private bundles: Bundle[] = []
  private files: { stem: string; path: string }[] = []
  private matched?: { from: unknown[]; map: Map<string, string> }
  private watching?: { since: number; until: number; seen: Map<string, string>; failed: Set<string> }
  private timer?: NodeJS.Timeout
  private problem?: string

  /** issue: the current one's papers. others: papers from earlier ones. */
  constructor(readonly folder: string, private downloads: () => string, private papers: () => { issue: Paper[]; others: Paper[] }, private trash: (path: string) => Promise<void>) {}

  view(): FullIssuesView {
    const { issue } = this.papers()
    return {
      watching: this.watching?.until, problem: this.problem, papers: issue.length, here: issue.filter((p) => this.map.has(keyOf(p))).length,
      bundles: this.bundles.map(({ name, pdfs, bytes, until }) => ({ name, pdfs, bytes, until })),
    }
  }

  get any() { return this.bundles.length > 0 }

  /** The paper's PDF, if it came with an issue. */
  file(p: Paper): string | undefined {
    const path = this.map.get(keyOf(p))
    return path && existsSync(path) ? path : undefined
  }

  private get map() {
    const { issue, others } = this.papers(), from = [this.files, issue, others]
    if (!this.matched?.from.every((f, i) => f === from[i])) this.matched = { from, map: matchFullIssue([...issue, ...others], this.files) }
    return this.matched!.map
  }

  /** Looks at the folder, and deletes what's been there for 30 days. */
  async look() {
    const names = (await readdir(this.folder).catch(() => [])).filter((n) => /^\d{4}-\d{2}-\d{2} /.test(n)).sort()
    const bundles: Bundle[] = [], files: typeof this.files = []
    for (const folder of names) {
      const path = join(this.folder, folder), until = new Date(`${folder.slice(0, 10)}T00:00`).getTime() + KEEP_FOR
      if (until < Date.now()) { await rm(path, { recursive: true, force: true }); continue }
      const pdfs = (await readdir(path).catch(() => [])).filter(isPdf)
      const sizes = await Promise.all(pdfs.map((n) => stat(join(path, n)).then((s) => s.size, () => 0)))
      bundles.unshift({ folder, name: folder.slice(11), pdfs: pdfs.length, bytes: sizes.reduce((sum, size) => sum + size, 0), until })
      files.push(...pdfs.map((n) => ({ stem: n.slice(0, -4), path: join(path, n) })))
    }
    this.bundles = bundles
    this.files = files
    this.onChange()
  }

  async deleteAll() {
    for (const { folder } of this.bundles) await rm(join(this.folder, folder), { recursive: true, force: true })
    await this.look()
  }

  // MARK: Downloads

  /** Only after the user asked for an issue, only for what comes after that, and for 5 minutes at most. */
  watch() {
    clearTimeout(this.timer)
    this.problem = undefined
    const now = Date.now()
    this.watching = { since: now, until: now + WATCH_FOR, seen: new Map(), failed: new Set() }
    this.next()
    this.onChange()
  }

  stop() {
    clearTimeout(this.timer)
    this.watching = undefined
    this.onChange()
  }

  private next() { this.timer = setTimeout(() => void this.check(), 2000) }

  private async check() {
    const { watching } = this
    if (!watching) return
    for (const name of (await readdir(this.downloads()).catch(() => [])).filter(isFullIssue)) {
      const path = join(this.downloads(), name), looks = await looksOf(path, watching.since)
      const settled = looks !== undefined && watching.seen.get(path) === looks
      if (looks) watching.seen.set(path, looks)
      if (!settled || watching.failed.has(looks) || this.watching !== watching) continue
      try {
        await this.take(path)
      } catch (e) {
        // It may still be arriving, and is tried again once it has changed.
        watching.failed.add(looks)
        this.problem = `Couldn’t use “${name}”: ${(e as Error).message}.`
        this.onChange()
        continue
      }
      if (this.watching === watching) this.watching = undefined
      const { here, papers } = this.view()
      this.problem = papers && !here ? 'The download came, but none of its papers are in this issue. Was it another issue?' : undefined
      this.onChange()
      this.onArrived()
      return
    }
    if (this.watching !== watching) return
    if (Date.now() < watching.until) return this.next()
    this.problem ??= 'No full issue came into Downloads in 5 minutes. Get it again to go on watching.'
    this.stop()
  }

  /** Its PDFs are kept here, and the download itself goes to the Trash. */
  private async take(path: string) {
    const name = basename(path).replace(/\.zip$/i, ''), arriving = join(this.folder, ARRIVING), to = join(this.folder, `${isoDay(new Date())} ${name}`)
    await rm(arriving, { recursive: true, force: true })
    await mkdir(arriving, { recursive: true })
    try {
      let count: number
      if (/\.zip$/i.test(path)) count = await unzipPdfs(path, arriving)
      else {
        const pdfs = (await readdir(path)).filter(isPdf)
        for (const pdf of pdfs) await copyFile(join(path, pdf), join(arriving, pdf))
        count = pdfs.length
      }
      if (!count) throw new Error('there are no PDFs in it')
      await rm(to, { recursive: true, force: true })
      await rename(arriving, to)
    } finally {
      await rm(arriving, { recursive: true, force: true })
    }
    await this.trash(path).catch((e) => console.error('Couldn’t move the full issue to the Trash:', e))
    await this.look()
  }
}

/** Something that stays the same once it has all arrived. Undefined for what was there before, or isn't an issue. */
async function looksOf(path: string, since: number): Promise<string | undefined> {
  const about = await stat(path).catch(() => undefined)
  if (!about || (about.birthtimeMs || about.ctimeMs) < since - 5000) return undefined
  if (about.isFile()) return /\.zip$/i.test(path) && about.size ? `${path}:${about.size}` : undefined
  const pdfs = (await readdir(path).catch(() => [])).filter(isPdf).sort()
  if (!pdfs.length) return undefined   // still unpacking
  return `${path}:${(await Promise.all(pdfs.map(async (n) => `${n}:${await stat(join(path, n)).then((s) => s.size, () => -1)}`))).join('|')}`
}
