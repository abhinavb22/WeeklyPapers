// Fetching and remembering. Ported from App/Library.swift and App/Triage.swift.
import { fetchCurrentIssue, newestFirst } from '../core/crossref'
import { emailURL, writeEmail, type Wording } from '../core/email'
import { fetchFieldMembers, fetchOpenAlex, fetchSpringer } from '../core/details'
import { ISSUE_JOURNALS, JOURNALS, type JournalID } from '../core/journals'
import { doiOf, FIELD_IDS, type ContentType, type Paper } from '../core/papers'
import { employersOf } from '../core/peopleSearch'
import type { PeopleData, Person } from '../core/people'
import { opensInBrowser } from '../core/pdfs'
import { isDue, lastWeek, type DateWindow } from '../core/schedule'
import { activePubMedJournals, defaultSettings, type Settings } from '../core/settings'
import { countPubMed, searchArXiv, searchPreprints, searchPubMed } from '../core/topicSearch'
import { termsOf, topicMatches, type TopicGroup } from '../core/topics'
import {
  abstractOf, automaticType, currentPapers, emptyData, issueLabel, issuePapers, makeRows, newPeoplePapers, overrideKey, searchable, searchText, TOPIC_SOURCES, typeLabel, wantedDownloads,
  type Row, type TopicSource, type Triage, type WeeklyData,
} from '../core/weekly'
import type { Backup } from './folder'
import type { Library } from './library'
import { People } from './people'
import type { BackupsView } from './backups'
import type { FullIssuesView } from './fullIssues'
import type { SyncView } from './sync'
import type { Secret } from './secrets'
import type { JsonFile } from './store'
import type { WidgetsView } from './widgets'

export interface View {
  rows: Row[]
  /** Collections, newest added first. */
  collection: Row[]
  /** Everything by the people followed. */
  people: Row[]
  loadingPeople: boolean
  /** Why some of their papers may be missing. */
  peopleNote?: string
  labels: string[]
  /** Paper ids, in reading order. */
  reading: string[]
  folder?: { path: string; missing: boolean }
  settings: Settings
  issues: ReturnType<typeof issueLabel>[]
  errors: string[]
  /** Why Nature's abstracts are missing. */
  abstractsNote?: string
  refreshing: boolean
  /** How many PDFs are still to be fetched without asking. */
  downloading?: number
  /** A ZIP is being made. */
  exporting?: boolean
  /** Cell's, downloaded whole. */
  fullIssues?: FullIssuesView
  lastRefresh?: number
  apiKey: { set: boolean; temporary: boolean }
  /** When the library sign-in was last saved. */
  signedIn?: number
  sync?: SyncView
  backup?: BackupsView
  /** Only where there are widgets. */
  widgets?: WidgetsView
  /** The version that's installed when the app restarts. */
  update?: string
}

interface Files { settings: JsonFile<Settings>; data: JsonFile<WeeklyData>; triage: JsonFile<Triage>; people: JsonFile<PeopleData> }

/** What a topic's Test counts. */
export type TopicCount = 'pubmedSelect' | 'pubmedAll' | Exclude<TopicSource, 'pubmed'>

export class Weekly {
  onChange = () => {}
  /** The lists are up to date: just fetched, or nothing was due. */
  onReady = () => {}
  /** Papers shown elsewhere, such as search results. */
  others: () => Paper[] = () => []
  /** While syncing: another computer may still list a paper this one doesn't, and would show it again. */
  keepsDismissals = () => false
  private settings: Settings
  private data: WeeklyData
  private triage: Triage
  private refreshing = false
  /** Something changed that needs fetching while a refresh was running. */
  private again = false
  private errors = new Map<string, string>()
  private abstractsNote?: string
  private people: People

  constructor(private files: Files, private apiKey: Secret<'springerKey'>, readonly library: Library) {
    library.onChange = () => this.onChange()
    const saved = files.settings.load()
    this.settings = { ...defaultSettings(), ...saved }
    if (!saved) files.settings.save(this.settings)   // keeps the first topics' ids
    this.data = { ...emptyData(), ...files.data.load() }
    this.triage = { later: [], dismissed: [], restored: [], ...files.triage.load() }
    this.people = new People(files.people, () => this.settings)
    this.people.onChange = () => this.onChange()
  }

  view(signedIn?: number): View {
    const { library, people } = this
    const { weekly, collection, people: byPeople } = makeRows(this.data, this.settings, this.triage, library, people)
    return {
      rows: weekly,
      collection,
      people: byPeople,
      loadingPeople: people.loading,
      peopleNote: people.note,
      labels: library.collection.labels,
      reading: library.reading.map((i) => i.id),
      folder: library.folder && { path: library.folder.path, missing: library.missing },
      settings: this.settings,
      issues: ISSUE_JOURNALS.filter((j) => this.settings.enabledJournals.includes(j)).flatMap((j) => this.data.issues[j] ?? []).map(issueLabel),
      errors: [...this.errors.values(), ...(people.error ? [people.error] : [])],
      abstractsNote: !this.apiKey.value && this.settings.enabledJournals.includes('nature')
        ? 'Add a free Springer Nature API key in Settings to see Nature’s abstracts.' : this.abstractsNote,
      refreshing: this.refreshing,
      lastRefresh: this.data.lastRefresh,
      apiKey: { set: this.apiKey.value !== '', temporary: this.apiKey.temporary },
      signedIn,
    }
  }

  saved = () => Promise.all([...Object.values(this.files).map((f) => f.saved()), this.library.stored()])

  get found() { return { triage: this.files.triage.found, settings: this.files.settings.found } }
  get failedToSave() { return this.files.settings.failed || this.files.triage.failed || this.library.failedToSave }
  get widgetSources() { return { data: this.data, settings: this.settings, triage: this.triage, people: this.people } }
  get state() { return { triage: this.triage, settings: this.settings } }

  /** What the other computers have. */
  take(triage: Triage | undefined, settings: Partial<Settings>) {
    if (triage) this.setTriage(triage)
    if (Object.keys(settings).length) this.changeSettings(settings)
  }

  paper = (id: string): Paper | undefined =>
    this.current().find((p) => p.id === id) ?? this.triage.later.find((p) => p.id === id)
    ?? this.library.collection.papers.find((p) => p.id === id) ?? this.others().find((p) => p.id === id)

  /** Every paper the app knows, Collections first. */
  known = (): Paper[] => [...this.library.collection.papers, ...this.triage.later, ...this.current()]

  get cellIssue() { return this.data.issues.cell }
  get citationStyle() { return this.settings.defaultCitationStyle }
  get proxyPrefix() { return this.settings.proxyPrefix }

  current = () => [...currentPapers(this.data, this.settings), ...this.people.papers]

  /** Papers in this week's issues whose PDFs are to be fetched without asking. */
  wanted(): Paper[] {
    const issues = new Map(issuePapers(this.data, this.settings).map((p) => [p.id, p]))
    return wantedDownloads(makeRows(this.data, this.settings, this.triage, this.library, this.people).weekly, this.settings).flatMap((r) => {
      const paper = issues.get(r.id)
      // Collections may hold it under another name, which the reader goes by.
      const copy = paper && (this.library.copyOf(paper) ?? paper)
      return copy && !opensInBrowser(copy) ? copy : []
    })
  }

  emailURL = (paper: Paper, longest?: number) => emailURL(paper, abstractOf(this.data, paper), this.settings, longest)

  /** How a wording looks for one of this week's papers. */
  previewEmail(wording: Wording) {
    const [paper] = this.current()
    return paper && writeEmail(paper, abstractOf(this.data, paper), wording)
  }

  /** Brings in what the Mac app backed up in a folder. */
  bringIn({ settings, triage }: Backup) {
    const later = [...this.triage.later, ...triage.later.filter((p) => !this.triage.later.some((o) => o.id === p.id))]
    const both = (a: string[], b: string[]) => [...new Set([...a, ...b])]
    this.setTriage({ later, dismissed: both(this.triage.dismissed, triage.dismissed), restored: both(this.triage.restored, triage.restored) })
    this.changeSettings(settings)
  }

  // MARK: Refreshing

  /** force (the Refresh button) checks every journal now; otherwise only what's due by the schedule. */
  async refresh(force: boolean) {
    // On its own: a first search can take minutes.
    void this.people.update(force).then(async (found) => { if (found) { await this.loadExtras(); this.save() } })
    if (this.refreshing) { this.again = true; return }
    const { settings, data } = this
    const now = new Date()
    const due = (source: string) => isDue(source, data.log, now, settings.updateSchedules)
    const journals = ISSUE_JOURNALS.filter((j) => settings.enabledJournals.includes(j) && (force || !data.issues[j] || due(j)))
    const sources = TOPIC_SOURCES.filter((s) => {
      const topics = searchable(settings, s)
      const missing = topics.some((t) => !data.topicPapers[s][t.id]) && now.getTime() - (data.log.attempted[s] ?? 0) > 3_600_000
      return topics.length > 0 && (missing || due(s) || (force && this.errors.has(s)))
    })
    if (!journals.length && !sources.length) return this.onReady()

    this.refreshing = true
    this.onChange()
    try {
      const week = lastWeek(now, settings.updateSchedules)
      const load = (source: TopicSource) => this.loadTopics(source, searchable(this.settings, source), week, true)
      await Promise.all([
        ...sources.filter((s) => s !== 'pubmed').map(load),
        // PubMed leaves out papers already in the issues, and the extras cover both.
        this.loadIssues(journals, now)
          .then(() => Promise.all([this.loadAbstracts(), sources.includes('pubmed') && load('pubmed')]))
          .then(() => this.loadExtras()),
      ])
      this.prune()
      data.lastRefresh = Date.now()
      void this.library.tidy(this.current())
    } finally {
      this.refreshing = false
      this.save()
    }
    if (this.again) { this.again = false; void this.refresh(false) } else this.onReady()
  }

  private async loadIssues(journals: JournalID[], now: Date) {
    this.errors.delete('journals')
    const failures: string[] = []
    await Promise.all(journals.map(async (j) => {
      try {
        this.data.issues[j] = await fetchCurrentIssue(j, now)
        this.logFetch(j, true)
        this.onChange()
      } catch (e) {
        failures.push(`${JOURNALS[j].name} (${(e as Error).message})`)
        this.logFetch(j, false)
      }
    }))
    if (failures.length) this.errors.set('journals', `Couldn’t update ${failures.join(', ')}. It will try again within the hour.`)
    this.save()
  }

  private logFetch(source: string, worked: boolean) {
    this.data.log[worked ? 'fetched' : 'attempted'][source] = Date.now()
    if (worked) delete this.data.log.attempted[source]
  }

  private save() {
    this.files.data.save(this.data)
    this.onChange()
  }

  /** whole: every topic of the source, so its slot counts as done. */
  private async loadTopics(source: TopicSource, topics: TopicGroup[], week: DateWindow, whole: boolean) {
    const failures: string[] = []
    for (const topic of topics) {
      try {
        const found = await this.search(source, topic, week)
        const now = this.settings.topics.find((t) => t.id === topic.id)
        if (now?.keywords === topic.keywords) this.data.topicPapers[source][topic.id] = found   // not edited meanwhile
      } catch (e) {
        failures.push(`${topic.name} (${(e as Error).message})`)
        // Nothing to show: count it as missing, so the next check looks again.
        if (!this.data.topicPapers[source][topic.id]?.length) delete this.data.topicPapers[source][topic.id]
      }
    }
    if (failures.length) this.errors.set(source, `Couldn’t update ${JOURNALS[source].name} for ${failures.join(', ')}.`)
    else this.errors.delete(source)
    if (whole) this.logFetch(source, !failures.length)
    this.onChange()
  }

  private async search(source: TopicSource, topic: TopicGroup, week: DateWindow): Promise<Paper[]> {
    const terms = termsOf(topic)
    if (source === 'pubmed') {
      const papers = await searchPubMed(terms, topic.restrictPubMed === false ? undefined : activePubMedJournals(this.settings), week)
      const inIssues = new Set(issuePapers(this.data, this.settings).map((p) => doiOf(p).toLowerCase()))
      return papers.filter((p) => !p.storedDOI || !inIssues.has(p.storedDOI)).sort(newestFirst)
    }
    const papers = source === 'arxiv' ? await searchArXiv(terms, week) : await searchPreprints(terms, week, source)
    return papers.filter((p) => topicMatches(topic, searchText(this.data, p)))
  }

  /** Nature abstracts, about 3 requests an issue. */
  private async loadAbstracts() {
    const nature = issuePapers(this.data, this.settings).filter((p) => p.journal === 'nature')
    this.abstractsNote = undefined
    if (!nature.length || !this.apiKey.value) return
    const missing = nature.filter((p) => !this.data.details[p.id])
    try {
      const found = await fetchSpringer(missing.map(doiOf), this.apiKey.value)
      for (const p of missing) {
        const detail = found.get(doiOf(p).toLowerCase())
        if (detail) this.data.details[p.id] = detail
      }
    } catch (e) {
      this.abstractsNote = (e as Error).message
    }
  }

  /** Types, subject areas and open abstracts. OpenAlex can lag a few days, so gaps are asked for again. */
  private async loadExtras() {
    const { data } = this
    const known = [...issuePapers(data, this.settings), ...Object.values(data.topicPapers.pubmed).flat(), ...newPeoplePapers(this.people, this.settings)]
    const missing = known.filter((p) => doiOf(p) && (!data.openAlex[p.id]?.type || !data.openAlex[p.id].fields.length))
    const openAlex = missing.length ? fetchOpenAlex(missing.map(doiOf)).then((found) => {
      for (const p of missing) {
        const info = found.get(doiOf(p).toLowerCase())
        if (info) data.openAlex[p.id] = info
      }
    }) : undefined
    const feeds = this.settings.enabledJournals.includes('nature') ? FIELD_IDS.map(async (field) => {
      data.fieldMembers[field] = [...new Set([...data.fieldMembers[field] ?? [], ...await fetchFieldMembers(field)])]
    }) : []
    // Only extras: without them the lists still work, and the next refresh asks again.
    await Promise.allSettled([openAlex, ...feeds])
  }

  /** Forgets details and dismissals of papers no longer in any list. */
  private prune() {
    const { data, triage } = this
    const lists = [...Object.values(data.issues).flatMap((i) => i.papers), ...Object.values(data.topicPapers).flatMap((t) => Object.values(t).flat()), ...this.people.papers]
    const listed = new Set(lists.map((p) => p.id))
    const kept = new Set([...listed, ...triage.later.map((p) => p.id)])
    const keep = <T>(items: Record<string, T>) => Object.fromEntries(Object.entries(items).filter(([id]) => kept.has(id)))
    data.details = keep(data.details)
    data.openAlex = keep(data.openAlex)
    for (const field of FIELD_IDS) data.fieldMembers[field] = data.fieldMembers[field]?.filter((id) => kept.has(id))
    if (!this.keepsDismissals()) this.setTriage({ ...triage, dismissed: triage.dismissed.filter((id) => listed.has(id)), restored: triage.restored.filter((id) => listed.has(id)) })
  }

  // MARK: Settings

  changeSettings(change: Partial<Settings>) {
    const before = this.settings
    this.settings = { ...before, ...change }
    this.files.settings.save(this.settings)
    if (change.topics) this.topicsChanged(before)
    if (change.people) this.people.changed()
    this.onChange()
    void this.refresh(false)   // journals and sources that were just switched on
  }

  async follow(person: Person) {
    this.changeSettings({ people: [...this.settings.people, person] })
    // For an iD typed in by hand: where they work, to show next to the name.
    if (!person.orcid || person.orcidInstitution) return
    const [orcidInstitution] = await employersOf(person.orcid).catch(() => [])
    if (orcidInstitution) this.changeSettings({ people: this.settings.people.map((p) => p.id === person.id ? { ...p, orcidInstitution } : p) })
  }

  /** New and edited topics are looked up now rather than on Sunday. */
  private topicsChanged(before: Settings) {
    const { topics } = this.settings
    const week = lastWeek(new Date(), this.settings.updateSchedules)
    for (const source of TOPIC_SOURCES) {
      const lists = this.data.topicPapers[source]
      for (const id of Object.keys(lists)) if (!topics.some((t) => t.id === id)) delete lists[id]
      const changed = searchable(this.settings, source).filter((t) => {
        const old = before.topics.find((o) => o.id === t.id)
        return old?.keywords !== t.keywords || (source === 'pubmed' && old.restrictPubMed !== t.restrictPubMed) || !lists[t.id]
      })
      for (const t of changed) lists[t.id] ??= []   // being fetched, so not missing
      if (changed.length) void this.loadTopics(source, changed, week, false).then(() => this.save())
    }
  }

  /** How many of last week's papers a topic would bring in. Undefined when the source didn't answer. */
  async countTopic(source: TopicCount, topic: TopicGroup): Promise<number | undefined> {
    const week = lastWeek(new Date(), this.settings.updateSchedules)
    try {
      if (source === 'pubmedSelect') return await countPubMed(termsOf(topic), activePubMedJournals(this.settings), week)
      if (source === 'pubmedAll') return await countPubMed(termsOf(topic), undefined, week)
      return (await this.search(source, topic, week)).length
    } catch {
      return undefined
    }
  }

  /** Tries a key, or the saved one. */
  async testApiKey(key: string): Promise<{ ok: boolean; message: string }> {
    const doi = issuePapers(this.data, this.settings).find((p) => p.journal === 'nature')
    try {
      const found = await fetchSpringer([doi ? doiOf(doi) : '10.1038/s41586-020-2649-2'], key.trim() || this.apiKey.value)
      return found.size ? { ok: true, message: 'The key works.' } : { ok: false, message: 'The key was accepted, but no record came back for a test paper.' }
    } catch (e) {
      const { message } = e as Error
      return { ok: false, message: message[0].toUpperCase() + message.slice(1) }
    }
  }

  async setApiKey(key: string) {
    this.apiKey.set(key.trim())
    await this.loadAbstracts()
    this.save()
  }

  /** The paper's type, and whether it was chosen by hand. */
  typeOf(paper: Paper): { type: ContentType; chosen: boolean } {
    const chosen = this.settings.typeOverrides[overrideKey(paper)]
    return { type: chosen ?? automaticType(this.data, paper), chosen: chosen !== undefined }
  }

  labelOf = (paper: Paper) => typeLabel(this.data, this.settings, paper)

  /** null goes back to the automatic type. */
  reassign(paper: Paper, type: ContentType | null) {
    const { [overrideKey(paper)]: _, ...others } = this.settings.typeOverrides
    // Only a choice that differs from the automatic one is kept.
    const typeOverrides = type && type !== automaticType(this.data, paper) ? { ...others, [overrideKey(paper)]: type } : others
    this.changeSettings({ typeOverrides })
  }

  // MARK: Dismiss and come back later (a paper is at most one of them)

  private setTriage(triage: Triage) {
    this.triage = triage
    this.files.triage.save(triage)
    this.onChange()
  }

  toggleDismissed(id: string) {
    const { later, dismissed, restored } = this.triage
    if (dismissed.includes(id)) return this.setTriage({ later, dismissed: dismissed.filter((d) => d !== id), restored })
    this.setTriage({ later: later.filter((p) => p.id !== id), dismissed: [...dismissed, id], restored: restored.filter((r) => r !== id) })
  }

  toggleLater(id: string) {
    const { later, dismissed, restored } = this.triage
    if (later.some((p) => p.id === id)) return this.setTriage({ later: later.filter((p) => p.id !== id), dismissed, restored })
    const paper = this.paper(id)
    if (paper) this.setTriage({ later: [...later, paper], dismissed: dismissed.filter((d) => d !== id), restored })
  }

  /** Brings back a paper the field filters skipped. */
  restore(id: string) {
    const { triage } = this
    if (!triage.restored.includes(id)) this.setTriage({ ...triage, restored: [...triage.restored, id] })
  }
}
