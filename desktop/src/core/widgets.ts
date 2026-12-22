// What the Mac's widgets show. Ported from App/Library.swift; the shapes are those of Shared/Shared.swift.
import { labelsOf, sortedLabels, toSwiftDate, type Collection, type ReadingItem } from './collection'
import { ISSUE_JOURNALS } from './journals'
import { displayJournal, plainTitle, shortDate, type ContentType, type Paper } from './papers'
import type { PaperSelection, Settings } from './settings'
import { uniqueBy } from './text'
import { abstractOf, automaticType, issueLabel, issuePapers, newPeoplePapers, overrideKey, TOPIC_SOURCES, typeLabel, usesSource, type PeoplePapers, type Triage, type WeeklyData } from './weekly'

export interface WidgetPaper { id: string; title: string; typeLabel: string; summary: string; isAISummary: boolean; journal: string; issueDate?: string }
/** updated: Swift's seconds. */
export interface WidgetSnapshot { journal: string; issueLabel: string; issueDate: string; sourceLabel: string; papers: WidgetPaper[]; updated: number }

export const ROTATIONS = { 15: '15 minutes', 30: '30 minutes', 60: 'hour', 120: '2 hours' }

export interface WidgetSources { data: WeeklyData; settings: Settings; triage: Triage; people: Pick<PeoplePapers, 'papers'>; summaries: Record<string, string> }

/** News from anywhere, and what the issues print outside their research sections, but no letter replies. */
function isWidgetItem(p: Paper, type: ContentType) {
  return type === 'news' || (type === 'other' && ISSUE_JOURNALS.includes(p.journal) && !p.title.toLowerCase().startsWith('reply to'))
}

export const publishersSummary = (data: WeeklyData, p: Paper) => (p.journal === 'cell' && p.feedSummary) || abstractOf(data, p) || p.feedSummary || ''

/** The field filters don't apply: they judge research. The selection only decides what the topics and people add. */
export function widgetPapers({ data, settings, triage, people }: WidgetSources): Paper[] {
  const { widgetSelection: chosen, widgetJournals } = settings
  const topics = settings.topics.filter((t) => chosen.topicIDs.includes(t.id))
  const extra = chosen.allThisWeek ? [] : [
    ...TOPIC_SOURCES.flatMap((s) => topics.filter((t) => usesSource(settings, s, t)).flatMap((t) => data.topicPapers[s][t.id] ?? [])),
    ...(chosen.people ? newPeoplePapers(people, settings) : []),
  ]
  const dismissed = new Set(triage.dismissed)
  return uniqueBy([...issuePapers(data, settings).filter((p) => widgetJournals.includes(p.journal)), ...extra], (p) => p.id)
    .filter((p) => !dismissed.has(p.id) && isWidgetItem(p, settings.typeOverrides[overrideKey(p)] ?? automaticType(data, p)))
}

function selectionLabel({ allThisWeek, topicIDs, people }: PaperSelection, { topics }: Settings) {
  if (allThisWeek) return 'This week'
  return [...topics.filter((t) => topicIDs.includes(t.id)).map((t) => t.name), ...(people ? ['People'] : [])].join(' + ') || 'Nothing chosen'
}

/** Undefined while the issues are still to be fetched, so the widget keeps what it has. */
export function widgetSnapshot(sources: WidgetSources, now: number): WidgetSnapshot | undefined {
  const { data, settings, summaries } = sources
  const issues = ISSUE_JOURNALS.filter((j) => settings.enabledJournals.includes(j)).flatMap((j) => data.issues[j] ?? [])
  if (settings.enabledJournals.length && !issues.length) return undefined
  const labels = issues.map(issueLabel)
  const issueDates = new Map(issues.flatMap((issue, i) => issue.papers.map((p) => [p.id, labels[i].date] as const)))
  return {
    journal: labels.length === 1 ? labels[0].name : 'Weekly Papers',
    issueLabel: labels.map((l) => l.name).join(' · '),
    issueDate: labels.map((l) => l.date).sort().at(-1) ?? '',
    sourceLabel: selectionLabel(settings.widgetSelection, settings),
    papers: widgetPapers(sources).map((p) => {
      const ai = settings.summarySource === 'ai' ? summaries[p.id] : undefined
      const date = issueDates.get(p.id) ?? (/^\d{4}-\d{2}-\d{2}$/.test(p.date) ? shortDate(p.date) : undefined)
      return { id: p.id, title: plainTitle(p), typeLabel: typeLabel(data, settings, p), summary: ai ?? publishersSummary(data, p), isAISummary: ai !== undefined, journal: displayJournal(p), ...(date && { issueDate: date }) }
    }),
    updated: toSwiftDate(now),
  }
}

/** With each paper's labels and the groups they're in, so choosing a group shows everything inside it. */
export const widgetReading = (reading: ReadingItem[], collection: Collection): ReadingItem[] =>
  reading.map((i) => ({ ...i, title: plainTitle(i), labels: sortedLabels(labelsOf(collection, i.id)) }))
