// What the weekly lists show, worked out from the fetched data. Ported from App/Library.swift and PaperListView.swift.
import { ISSUE_JOURNALS, JOURNALS, type JournalID } from './journals'
import { plainTitle, classify, displayJournal, doiOf, FIELD_IDS, TYPE_TITLES, type ArticleDetail, type ContentType, type Field, type Issue, type OpenAlexInfo, type Paper } from './papers'
import { isoDay, lastWeek, type FetchLog } from './schedule'
import type { Settings } from './settings'
import { collectionFinder, daysLeft, labelsOf, newestAdded, type Collection, type ReadingItem } from './collection'
import type { SupplementFile } from './supplements'
import { uniqueBy } from './text'
import { termsOf, topicMatches, type TopicGroup } from './topics'

export const TOPIC_SOURCES = ['pubmed', 'biorxiv', 'medrxiv', 'arxiv'] as const
export type TopicSource = (typeof TOPIC_SOURCES)[number]

/** Everything fetched. Kept between launches. */
export interface WeeklyData {
  issues: Partial<Record<JournalID, Issue>>
  /** By paper id. */
  details: Record<string, ArticleDetail>
  openAlex: Record<string, OpenAlexInfo>
  fieldMembers: Partial<Record<Field, string[]>>
  /** Last week's papers by topic id. */
  topicPapers: Record<TopicSource, Record<string, Paper[]>>
  log: FetchLog
  lastRefresh?: number
}

export const emptyData = (): WeeklyData => ({
  issues: {}, details: {}, openAlex: {}, fieldMembers: {},
  topicPapers: { pubmed: {}, biorxiv: {}, medrxiv: {}, arxiv: {} },
  log: { fetched: {}, attempted: {} },
})

/** The Mac's triage.json. */
export interface Triage { later: Paper[]; dismissed: string[]; restored: string[] }

/** A paper as the window shows it. */
export interface Row {
  id: string
  journal: JournalID
  journalName: string
  title: string
  authors: string[]
  date: string
  summary: string
  /** "My summary" from the user's own note. */
  mine?: string
  type: ContentType
  typeLabel: string
  openAccess: boolean
  topics: string[]
  /** Followed people who wrote it, by id. */
  people: string[]
  /** By someone followed, and first listed last week. */
  newByPeople: boolean
  /** In Weekly only for its author, so not in its source's own list. */
  onlyPeople: boolean
  /** Skipped by the field filters, and not brought back. */
  skipped: boolean
  later: boolean
  dismissed: boolean
  /** False when the same paper is already in Weekly from another source; it still shows in its own list. */
  weekly: boolean
  collected: boolean
  /** Its PDF is in Papers/. */
  saved: boolean
  supplements: SupplementFile[]
  labels: string[]
  reading?: 'unread' | 'read'
  /** Taken out of Collections: days until it's gone. */
  daysLeft?: number
  /** What the search box looks in. */
  text: string
}

const SOURCE_SWITCH = {
  pubmed: ['pubmedEnabled', 'includePubMed'], biorxiv: ['biorxivEnabled', 'includeBioRxiv'],
  medrxiv: ['medrxivEnabled', 'includeMedRxiv'], arxiv: ['arxivEnabled', 'includeArXiv'],
} as const

export function usesSource(settings: Settings, source: TopicSource, topic: TopicGroup): boolean {
  const [everywhere, here] = SOURCE_SWITCH[source]
  return settings[everywhere] && topic[here] !== false
}

/** Topics to look up in a source. */
export const searchable = (settings: Settings, source: TopicSource) =>
  settings.topics.filter((t) => usesSource(settings, source, t) && termsOf(t).length > 0)

export const issuePapers = (data: WeeklyData, settings: Settings) =>
  ISSUE_JOURNALS.filter((j) => settings.enabledJournals.includes(j)).flatMap((j) => data.issues[j]?.papers ?? [])

const topicPapers = (data: WeeklyData, settings: Settings, source: TopicSource) =>
  settings.topics.filter((t) => usesSource(settings, source, t)).flatMap((t) => data.topicPapers[source][t.id] ?? [])

/** Every paper in a weekly list, once per id. */
export const currentPapers = (data: WeeklyData, settings: Settings): Paper[] =>
  uniqueBy([...issuePapers(data, settings), ...TOPIC_SOURCES.flatMap((s) => topicPapers(data, settings, s))], (p) => p.id)

export const overrideKey = (p: Paper) => doiOf(p).toLowerCase() || p.id

export const automaticType = (data: WeeklyData, p: Paper) => classify(p, data.details[p.id]?.articleType, data.openAlex[p.id]?.type)

/** "Report", "Review"…: the journal's own word for it, if it has one. */
export function typeLabel(data: WeeklyData, settings: Settings, p: Paper): string {
  const chosen = settings.typeOverrides[overrideKey(p)]
  const own = p.journal === 'pubmed' || chosen ? undefined : data.details[p.id]?.articleType || p.feedType
  return own || TYPE_TITLES[chosen ?? automaticType(data, p)].singular
}

export const abstractOf = (data: WeeklyData, p: Paper) =>
  data.details[p.id]?.abstract || p.crossrefAbstract || data.openAlex[p.id]?.abstract || ''

export const searchText = (data: WeeklyData, p: Paper) =>
  [p.title, abstractOf(data, p), p.feedSummary ?? '', (data.details[p.id]?.keywords ?? []).join(' ')].join(' ')

export interface Shelf { collection: Collection; reading: ReadingItem[]; isSaved: (p: Paper) => boolean; noteSummary: (p: Paper) => string | undefined; supplements?: (p: Paper) => SupplementFile[] }

/** Papers by the people followed, newest first, and which of those people wrote a paper. */
export interface PeoplePapers { papers: Paper[]; authors: (p: Paper) => string[] }

/** Weekly ▸ People: what Europe PMC first listed last week, so a paper listed late shows in the week it's listed. */
export function newPeoplePapers({ papers }: Pick<PeoplePapers, 'papers'>, settings: Settings): Paper[] {
  const week = lastWeek(new Date(), settings.updateSchedules)
  const from = isoDay(week.from), to = isoDay(week.to)
  return papers.filter(({ indexed = '' }) => indexed.slice(0, 10) >= from && indexed.slice(0, 10) <= to)
}

/** The weekly papers, Collections (newest added first), and everything by the people followed. */
export function makeRows(data: WeeklyData, settings: Settings, triage: Triage, shelf: Shelf, people: PeoplePapers = { papers: [], authors: () => [] }): { weekly: Row[]; collection: Row[]; people: Row[] } {
  const listed = currentPapers(data, settings)
  const listedIds = new Set(listed.map((p) => p.id))
  const fresh = newPeoplePapers(people, settings)
  const freshIds = new Set(fresh.map((p) => p.id))
  const current = uniqueBy([...listed, ...fresh], (p) => p.id)
  const later = [...triage.later].sort((a, b) => a.date < b.date ? 1 : -1)
  // The same paper from two sources counts once in Weekly.
  const seen = new Set<string>()
  const weekly = new Set(current.filter((p) => { const doi = doiOf(p).toLowerCase(); return !doi || (!seen.has(doi) && seen.add(doi)) }).map((p) => p.id))
  const laterIds = new Set(triage.later.map((p) => p.id))
  const dismissed = new Set(triage.dismissed), restored = new Set(triage.restored)
  const members = FIELD_IDS.map((field) => ({ field, ids: new Set(data.fieldMembers[field]) }))
  const excluded = new Set(settings.excludedFields)
  // Topic → the papers its searches found.
  const found = new Map(settings.topics.map((t) => [t.id, new Set(TOPIC_SOURCES.flatMap((s) =>
    usesSource(settings, s, t) ? (data.topicPapers[s][t.id] ?? []).map((p) => p.id) : []))]))

  const collectedCopy = collectionFinder(shelf.collection)
  const reading = new Map(shelf.reading.map((i) => [i.id, i.read ? 'read' as const : 'unread' as const]))
  const now = Date.now()

  const row = (p: Paper): Row => {
    const copy = collectedCopy(p)
    const removing = copy && shelf.collection.removing[copy.id]
    const text = searchText(data, p)
    const type = settings.typeOverrides[overrideKey(p)] ?? automaticType(data, p)
    const fields = members.filter((m) => m.ids.has(p.id) || data.openAlex[p.id]?.fields.includes(m.field))
    const abstract = abstractOf(data, p)
    return {
      id: p.id,
      journal: p.journal,
      journalName: displayJournal(p),
      title: plainTitle(p),
      authors: p.authors,
      date: p.date,
      // Cell's editors write a short summary that reads better than the abstract.
      summary: (p.journal === 'cell' && p.feedSummary) || abstract || p.feedSummary || '',
      mine: copy && shelf.noteSummary(copy),
      type,
      typeLabel: typeLabel(data, settings, p),
      openAccess: p.isOpenAccess,
      topics: settings.topics.filter((t) => found.get(t.id)!.has(p.id) || topicMatches(t, text)).map((t) => t.id),
      people: people.authors(p),
      newByPeople: freshIds.has(p.id),
      onlyPeople: !listedIds.has(p.id) && !laterIds.has(p.id),
      skipped: fields.length > 0 && fields.every((m) => excluded.has(m.field)) && !restored.has(p.id),
      later: laterIds.has(p.id),
      dismissed: dismissed.has(p.id),
      weekly: weekly.has(p.id) || laterIds.has(p.id),
      collected: copy !== undefined,
      saved: shelf.isSaved(copy ?? p),
      supplements: shelf.supplements?.(copy ?? p) ?? [],
      labels: copy ? labelsOf(shelf.collection, copy.id) : [],
      reading: copy && reading.get(copy.id),
      daysLeft: removing === undefined ? undefined : daysLeft(removing, now),
      text,
    }
  }
  // This week's issues first, as Europe PMC may not have them yet.
  const inIssues = issuePapers(data, settings).filter((p) => people.authors(p).length)
  const dois = new Set(inIssues.map((p) => doiOf(p).toLowerCase()))
  const byPeople = [...inIssues, ...people.papers.filter((p) => !dois.has(doiOf(p).toLowerCase()))]
  return { weekly: uniqueBy([...current, ...later], (p) => p.id).map(row), collection: newestAdded(shelf.collection).map(row), people: byPeople.map(row) }
}

/** The rows whose PDFs are fetched without asking: open-access research in Nature's journals, which give them to an app. */
export function wantedDownloads(rows: Row[], { downloadLevel, downloadSelection: { allThisWeek, topicIDs, people } }: Settings): Row[] {
  if (downloadLevel !== 'openAccess') return []
  return rows.filter((r) => r.openAccess && !r.saved && JOURNALS[r.journal].site === 'nature' && (r.type === 'research' || r.type === 'review')
    && (allThisWeek ? !r.skipped : (people && r.people.length > 0) || r.topics.some((t) => topicIDs.includes(t))))
}

const SHORT_MONTH = /^(\d+ [A-Z][a-z]{2})[a-z]*( \d{4})$/

export const issueLabel = (issue: Issue) => ({
  journal: issue.journal,
  name: JOURNALS[issue.journal].name,
  label: `Vol ${issue.volume} · Issue ${issue.number}`,
  date: issue.dateText.replace(SHORT_MONTH, '$1$2'),
})
