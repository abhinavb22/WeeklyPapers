import { describe, expect, it } from 'vitest'
import { addPaper, emptyCollection, setLabel } from '../src/core/collection'
import type { Paper } from '../src/core/papers'
import { defaultSettings, type Settings } from '../src/core/settings'
import { emptyData } from '../src/core/weekly'
import { widgetReading, widgetSnapshot } from '../src/core/widgets'

const paper = (id: string, extra: Partial<Paper> = {}): Paper => ({ id, journal: 'science', title: id, authors: [], date: '2026-01-02', isOpenAccess: false, storedDOI: `10.1/${id}`, ...extra })
const data = {
  ...emptyData(),
  issues: {
    science: { journal: 'science' as const, volume: '1', number: '2', dateText: '1 January 2026', papers: [
      paper('news', { feedType: 'In Depth', crossrefAbstract: 'What happened.' }), paper('research', { feedType: 'Report' }), paper('forum', { feedType: 'Policy Forum', title: 'A <i>forum</i>' }),
      paper('reply', { feedType: 'Letters', title: 'Reply to Li: no' }), paper('gone', { feedType: 'In Depth' })] },
    cell: { journal: 'cell' as const, volume: '3', number: '4', dateText: '31 December 2025', papers: [paper('preview', { journal: 'cell', feedType: 'Preview', feedSummary: 'In brief', crossrefAbstract: 'Long' })] },
  },
  topicPapers: { ...emptyData().topicPapers, pubmed: { T: [paper('pm-news', { journal: 'pubmed', feedType: 'News', journalName: 'BMJ' }), paper('pm-letter', { journal: 'pubmed', feedType: 'Letter' })] } },
}
const show = (extra: Partial<Settings> = {}, summaries: Record<string, string> = {}, issues = data.issues) => widgetSnapshot({
  data: { ...data, issues }, settings: { ...defaultSettings(), enabledJournals: ['science', 'cell'], topics: [{ id: 'T', name: 'Metals', keywords: 'zinc' }], ...extra },
  triage: { later: [], dismissed: ['gone'], restored: [] }, people: { papers: [] }, summaries,
}, Date.UTC(2001, 0, 1, 0, 0, 5))

describe('the paper widget', () => {
  it('shows what the ticked journals print outside research, but no letter replies', () => {
    const shown = show()!
    expect(shown.papers.map((p) => p.id)).toEqual(['news', 'forum'])
    expect(shown.papers[1]).toEqual({ id: 'forum', title: 'A forum', typeLabel: 'Policy Forum', summary: '', isAISummary: false, journal: 'Science', issueDate: '1 Jan 2026' })
    expect(shown).toMatchObject({ journal: 'Weekly Papers', sourceLabel: 'This week', updated: 5 })
  })
  it('adds news for chosen topics', () => {
    const shown = show({ widgetJournals: ['cell'], widgetSelection: { allThisWeek: false, topicIDs: ['T'], people: true } })!
    expect(shown.papers.map((p) => [p.id, p.journal, p.issueDate, p.summary])).toEqual([['preview', 'Cell', '31 Dec 2025', 'In brief'], ['pm-news', 'BMJ', '2 Jan 2026', '']])
    expect(shown.sourceLabel).toBe('Metals + People')
  })
  it('uses AI summaries only when chosen', () => {
    expect(show({ summarySource: 'ai' }, { news: 'Short.' })!.papers[0]).toMatchObject({ summary: 'Short.', isAISummary: true })
    expect(show({}, { news: 'Short.' })!.papers[0]).toMatchObject({ summary: 'What happened.', isAISummary: false })
  })
  it('keeps what it has until the issues are here', () => {
    expect(show({}, {}, {} as typeof data.issues)).toBeUndefined()
  })
})

it('the reading list widget gets each paper’s labels, with their groups', () => {
  const collection = setLabel(addPaper(emptyCollection(), paper('a'), 0), 'AI:Biology', 'a', true)
  const item = { id: 'a', title: 'A', journal: 'Cell', date: '2026', read: false, added: 1 }
  expect(widgetReading([item], collection)).toEqual([{ ...item, labels: ['AI', 'AI:Biology'] }])
})
