// Keeps the papers of the people followed up to date, one person at a time.
import { authorFinder, paperKeys, personName, type PeopleData, type Person } from '../core/people'
import { findPapers, oldestDay, searchKey } from '../core/peopleSearch'
import { newestFirst } from '../core/crossref'
import type { Paper } from '../core/papers'
import { addDays, lastSlot } from '../core/schedule'
import type { Settings } from '../core/settings'
import type { JsonFile } from './store'

const HOUR = 3_600_000

export class People {
  onChange = () => {}
  loading = false
  /** Which of the people followed wrote a paper. */
  authors!: (p: Paper) => string[]
  private data: PeopleData
  /** By person id: why their papers couldn't be updated, and why some may be missing. */
  private errors = new Map<string, string>()
  private problems = new Map<string, string>()

  constructor(private file: JsonFile<PeopleData>, private settings: () => Settings) {
    this.data = { papers: [], found: {}, ...file.load() }
    this.changed()
  }

  /** Newest first. */
  get papers() { return this.data.papers }

  private about(reasons: Map<string, string>) {
    return this.settings().people.filter((p) => reasons.has(p.id)).map((p) => `${personName(p)} (${reasons.get(p.id)})`).join(', ')
  }
  get error() {
    const who = this.about(this.errors)
    return who ? `Couldn’t update papers by ${who}. It will try again within the hour.` : undefined
  }
  get note() {
    const who = this.about(this.problems)
    return who ? `OpenAlex papers couldn’t be updated for ${who}. Those found before are kept.` : undefined
  }

  /** After people were added, changed or removed. Papers nobody followed wrote are forgotten. */
  changed() {
    const { people } = this.settings()
    const { found, papers } = this.data
    const followed = Object.fromEntries(people.flatMap((p) => found[p.id] ? [[p.id, found[p.id]]] : []))
    const kept = new Set(Object.values(followed).flatMap((f) => f.papers))
    const removed = Object.keys(followed).length !== Object.keys(found).length || papers.some((p) => !kept.has(p.id))
    this.data = { found: followed, papers: papers.filter((p) => kept.has(p.id)) }
    this.authors = authorFinder(people, followed)
    if (removed) this.file.save(this.data)
  }

  private isDue(person: Person, now: number) {
    const settings = this.settings()
    const found = this.data.found[person.id]
    const key = searchKey(person, settings)
    if (found?.tried?.for === key && now - found.tried.at < HOUR) return false
    return found?.for !== key || found.fetched < lastSlot('people', new Date(now), settings.updateSchedules).getTime()
  }

  /** Fetches what's due. again: also what failed within the hour. Returns whether anything was fetched. */
  async update(again: boolean): Promise<boolean> {
    if (again) for (const found of Object.values(this.data.found)) delete found.tried
    if (this.loading) return false   // the loop below takes in whatever changed
    let any = false
    for (let person; (person = this.settings().people.find((p) => this.isDue(p, Date.now()))); any = true) {
      this.loading = true
      this.onChange()
      await this.load(person)
    }
    this.loading = false
    if (any) this.onChange()
    return any
  }

  private async load(person: Person) {
    const settings = this.settings()
    const key = searchKey(person, settings)
    const before = this.data.found[person.id]
    const now = new Date()
    // Only what's new, from a little before the last time.
    const window = before?.for === key ? { from: addDays(new Date(before.fetched), -2), to: now } : undefined
    const known = new Map(this.data.papers.flatMap((p) => paperKeys(p).map((k) => [k, p])))
    const result = await findPapers(person, settings, known, now, window).catch((e: Error) => e)

    const current = this.settings().people.find((p) => p.id === person.id)
    if (!current || searchKey(current, this.settings()) !== key) return   // changed meanwhile
    if (result instanceof Error) {
      this.errors.set(person.id, result.message)
      this.data.found[person.id] = { ...before ?? { for: '', papers: [], works: [], fetched: 0 }, tried: { for: key, at: Date.now() } }
      this.file.save(this.data)
      return
    }
    this.errors.delete(person.id)
    if (result.problem) this.problems.set(person.id, result.problem)
    else this.problems.delete(person.id)
    const papers = new Map([...this.data.papers, ...result.papers].map((p) => [p.id, p]))
    const oldest = oldestDay(settings, now)
    // A full search replaces what was there, unless part of it failed.
    const kept = window || result.problem ? before : undefined
    const ids = new Set([...kept?.papers ?? [], ...result.papers.map((p) => p.id)])
    this.data = {
      papers: [...papers.values()].sort(newestFirst),
      found: { ...this.data.found, [person.id]: {
        for: key,
        papers: [...ids].filter((id) => !oldest || papers.get(id)!.date >= oldest),
        works: [...new Set([...kept?.works ?? [], ...result.works])],
        fetched: now.getTime(),
      } },
    }
    this.changed()
    this.file.save(this.data)
  }
}
