import { useEffect, useMemo, useRef, useState } from 'react'
import { JOURNALS, type JournalID } from '../core/journals'
import { CONTENT_TYPES, TYPE_TITLES, type ContentType } from '../core/papers'
import { TOPIC_SOURCES, usesSource, type Row } from '../core/weekly'
import type { View } from '../main/weekly'
import { CitationExport } from './CitationExport'
import { Icon, type IconName } from './Icon'
import { LabelBar, usePaperFilter } from './Labels'
import { NotesPage, notesSubtitle, useNotes } from './notes/NotesPage'
import { undoTyping } from './notes/editor'
import { LabelChoice, ReadingList } from './ReadingList'
import { useRemembered } from './remembered'
import { Empty, PaperRow, SectionHeader, TYPE_LOOK } from './Row'
import { SettingsDialog, type SettingsTab } from './Settings'
import { Sidebar, type Selection } from './Sidebar'

const { weekly } = window.api
/** In the order of the buttons above the list. */
const TYPE_CHIPS: ContentType[] = ['news', 'research', 'review', 'other']
const TITLES: Partial<Record<Selection, string>> = { weekly: 'Weekly', collections: 'Collections', readingList: 'My reading list', notes: 'Notes' }
const isOwn = (s: Selection) => s === 'collections' || s === 'readingList' || s === 'notes'

export function App() {
  const [view, setView] = useState<View>()
  const [selection, setSelection] = useRemembered<Selection>('sidebarSelection', 'weekly')
  const [topics, setTopics] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [exporting, setExporting] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>()
  const [sidebar, setSidebar] = useRemembered<'shown' | 'hidden'>('sidebar', 'shown')
  const [readingLabel, setReadingLabel] = useRemembered<string>('readingListLabel', '')
  const filter = usePaperFilter(view?.labels ?? [])
  const notes = useNotes()
  const searchBox = useRef<HTMLInputElement>(null)

  useEffect(() => {
    weekly.onView(setView)
    void weekly.view().then(setView)
    window.api.onCommand((command) => {
      if (command === 'settings') setSettingsTab((tab) => tab ?? 'journals')
      if (command === 'notes') setSelection('notes')
      if (command === 'undo' || command === 'redo') undoTyping(command)
      if (command === 'find') searchBox.current?.select()
    })
    window.addEventListener('keydown', (e) => {
      // On a Mac the menu bar handles it.
      if (e.ctrlKey && e.key.toLowerCase() === 'o' && !navigator.platform.startsWith('Mac')) { e.preventDefault(); void window.api.run('open') }
    })
  }, [])

  const lists = useMemo(() => view && listsOf(view), [view])
  if (!view || !lists) return null
  const { settings } = view
  // A journal or source that was just switched off.
  const current: Selection = isOwn(selection) || lists.some((l) => l.id === selection) ? selection : 'weekly'
  const own = isOwn(current)
  const inList = own ? view.collection : lists.find((l) => l.id === current)!.rows
  const chosen = topics.filter((id) => settings.topics.some((t) => t.id === id))
  const query = search.trim().toLowerCase()
  const searched = query ? inList.filter((r) => r.text.toLowerCase().includes(query)) : inList
  const base = own ? searched.filter(filter.passes) : chosen.length ? searched.filter((r) => chosen.some((id) => r.topics.includes(id))) : searched
  const rows = base.filter((r) => settings.listTypes.includes(r.type))

  const reading = view.collection.filter((r) => r.reading)
  const unread = reading.filter((r) => r.reading === 'unread').length
  const readingLabels = view.labels.filter((l) => reading.some((r) => r.labels.includes(l)))
  const readingOnly = readingLabels.includes(readingLabel) ? readingLabel : ''

  return (
    <div id="app" data-title-font={settings.titleFont}>
      {sidebar === 'shown' && <Sidebar current={current} select={setSelection} openSettings={() => setSettingsTab('journals')}
        lists={lists.slice(1).map(({ id, name, rows: all }) => ({ id: id as JournalID, name, caption: caption(view, id as JournalID), count: all.length }))}
        counts={{ weekly: lists[0].rows.length, collections: view.collection.filter((r) => r.daysLeft === undefined).length, readingList: unread, notes: notes.length }} />}
      <button id="toggle-sidebar" aria-label="Sidebar" aria-pressed={sidebar === 'shown'} title={sidebar === 'shown' ? 'Hide the sidebar' : 'Show the sidebar'} onClick={() => setSidebar(sidebar === 'shown' ? 'hidden' : 'shown')}><Icon name="sidebar" /></button>
      <div id="content">
        <header id="title-bar">
          <div className="titles">
            <h1>{TITLES[current] ?? JOURNALS[current as JournalID].name}</h1>
            <p>{current === 'collections' ? librarySubtitle(view) : current === 'readingList' ? `${unread} to read · ${reading.length - unread} read` : current === 'notes' ? notesSubtitle(notes) : subtitle(view, current)}</p>
          </div>
          <span className="spring" />
          {current === 'readingList' && <LabelChoice labels={readingLabels} chosen={readingOnly} choose={setReadingLabel} />}
          <div className="tools">
            <button id="refresh" aria-label="Refresh" aria-busy={view.refreshing} disabled={view.refreshing} onClick={() => weekly.refresh()}
              title={`Check for new issues and papers${view.lastRefresh ? ` (last checked ${new Date(view.lastRefresh).toLocaleString()})` : ''}`}><Icon name="refresh" /></button>
            {current === 'collections' && <button id="export-citations" aria-label="Export Citations" title="Export citations for the papers shown (or all of Collections) for EndNote, Zotero and others, or as a reference list" onClick={() => setExporting(true)}><Icon name="quotes" /></button>}
          </div>
          <label className="search"><Icon name="find" /><input ref={searchBox} type="search" placeholder="Search titles and summaries" aria-label="Search this list" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
        </header>
        {current !== 'readingList' && current !== 'notes' && <div className="bar types" role="group" aria-label="Types">
          {TYPE_CHIPS.map((type) => (
            <Chip key={type} on={settings.listTypes.includes(type)} count={base.filter((r) => r.type === type).length} label={TYPE_TITLES[type].title} {...TYPE_LOOK[type]}
              toggle={() => weekly.change({ listTypes: toggled(settings.listTypes, type) })} />
          ))}
        </div>}
        {current === 'collections' && <LabelBar filter={filter} view={view} />}
        {!own && <div className="bar" role="group" aria-label="Topics">
          <span className="symbol" data-color="cyan"><Icon name="number" /></span>
          {!settings.topics.length && <span className="quiet">No topics yet</span>}
          {settings.topics.map((t) => (
            <Chip key={t.id} on={chosen.includes(t.id)} count={searched.filter((r) => r.topics.includes(t.id)).length} label={t.name} color="cyan"
              toggle={() => setTopics(toggled(chosen, t.id))} />
          ))}
          {chosen.length > 0 && <button className="link" onClick={() => setTopics([])}>Show all</button>}
          <span className="spring" />
          <button className="link" onClick={() => setSettingsTab('topics')}><Icon name="settings" />Edit topics</button>
        </div>}
        {current === 'notes' ? <NotesPage entries={notes} search={search} /> : <main id="list" tabIndex={-1} key={current}>
          {[...(own ? [] : view.errors), ...folderNote(view, own)].map((message) => <p key={message} className="notice" role="status">{message}</p>)}
          {view.abstractsNote && (current === 'weekly' || current === 'nature') && <p className="notice mild" role="status">{view.abstractsNote}<span className="spring" /><button className="plain" onClick={() => setSettingsTab('journals')}>Open Settings</button></p>}
          {current === 'readingList' ? <ReadingList rows={searched} order={view.reading} labels={view.labels} only={readingOnly} />
            : rows.length ? <Sections rows={rows} view={view} own={own} />
            : <Nothing view={view} selection={current} hasPapers={inList.length > 0} filtered={own ? filter.savedOnly || filter.noLabel || filter.labels.length > 0 || query !== '' : chosen.length > 0 || query !== ''} />}
        </main>}
      </div>
      {exporting && <CitationExport shown={rows} all={view.collection} format={settings.citationFormat} close={() => setExporting(false)} />}
      {settingsTab && <SettingsDialog view={view} tab={settingsTab} show={setSettingsTab} close={() => setSettingsTab(undefined)} />}
    </div>
  )
}

const toggled = <T,>(items: T[], item: T) => items.includes(item) ? items.filter((i) => i !== item) : [...items, item]

/** Weekly, then each journal and source that's switched on. */
function listsOf({ rows, settings, issues }: View): { id: Selection; name: string; rows: Row[] }[] {
  const shown = settings.filteredDisplay === 'hide' ? rows.filter((r) => !r.skipped) : rows
  const sources = TOPIC_SOURCES.filter((s) => settings.topics.some((t) => usesSource(settings, s, t)))
  return [
    { id: 'weekly', name: 'Weekly', rows: shown.filter((r) => r.weekly) },
    ...[...issues.map((i) => i.journal), ...sources].map((id) => ({ id, name: JOURNALS[id].name, rows: shown.filter((r) => r.journal === id) })),
  ]
}

/** Under a journal's or source's name in the sidebar. */
function caption({ issues }: View, id: JournalID): string {
  const issue = issues.find((i) => i.journal === id)
  if (issue) return `${issue.label} · ${issue.date}`
  return id === 'pubmed' ? 'Papers for your topics' : 'Preprints for your topics'
}

function subtitle({ issues, settings }: View, selection: Selection): string {
  const issue = issues.find((i) => i.journal === selection)
  if (issue) return `${issue.label} · ${issue.date}`
  if (selection === 'pubmed') return 'Your topics · last 7 days'
  if (selection !== 'weekly') return `Preprints for your topics · last 7 days · via ${selection === 'arxiv' ? 'arXiv' : 'Europe PMC'}`
  const names = issues.map((i) => `${i.name} ${i.date}`)
  const journals = names.length > 3 ? [...names.slice(0, 3), `${names.length - 3} more`] : names
  return [...journals, ...TOPIC_SOURCES.filter((s) => settings.topics.some((t) => usesSource(settings, s, t))).map((s) => JOURNALS[s].name)].join(' · ')
}

function Nothing({ view, selection, hasPapers, filtered }: { view: View; selection: Selection; hasPapers: boolean; filtered: boolean }) {
  if (hasPapers) return <Empty icon="filter" title="Nothing here">{filtered ? 'No papers match the search and filters above.' : 'No papers match. Try turning on more types above.'}</Empty>
  if (selection === 'collections') return <Empty icon="bookmark" title="Your collection is empty">Click the bookmark next to a paper in Weekly, or choose a folder the Mac app uses with File ▸ Choose Folder…</Empty>
  if (view.refreshing) return <Empty icon="refresh" title="Loading this week’s papers…" />
  return selection === 'weekly' ? <Empty icon="weekly" title="No papers yet">Press Refresh to load this week’s issues.</Empty> : <Empty icon="filter" title="Nothing here this week" />
}

function Chip({ on, label, count, toggle, color, icon }: { on: boolean; label: string; count: number; toggle: () => void; color: string; icon?: IconName }) {
  return <button className="chip" data-color={color} aria-pressed={on} onClick={toggle}>{icon && <Icon name={icon} />}{label} <span>{count}</span></button>
}

const librarySubtitle = ({ collection }: View) => `${collection.length} ${collection.length === 1 ? 'paper' : 'papers'} · ${collection.filter((r) => r.saved).length} saved`

const folderNote = ({ folder }: View, own: boolean) => own && folder?.missing ? [`Your folder can’t be found (${folder.path}), so saved PDFs can’t be opened until it’s back.`] : []

// MARK: The list

function Sections({ rows, view, own }: { rows: Row[]; view: View; own: boolean }) {
  // Collections doesn't care what Weekly set aside.
  if (own) rows = rows.map((r) => ({ ...r, later: false, skipped: false, dismissed: r.daysLeft !== undefined }))
  const later = rows.filter((r) => r.later)
  const dismissed = rows.filter((r) => r.dismissed)
  const rest = rows.filter((r) => !r.later && !r.dismissed)
  const byType = (type: ContentType) => rest.filter((r) => !r.skipped && r.type === type)
  const sections: { title: string; icon: IconName; color: string; dimmed?: boolean; rows: Row[] }[] = [
    { title: 'Come back later', icon: 'questioned', color: 'blue', rows: later },
    ...CONTENT_TYPES.map((type) => ({ title: TYPE_TITLES[type].title, ...TYPE_LOOK[type], rows: byType(type) })),
    // Dismissed by hand, then skipped by the field filters.
    { title: own ? 'Removed · deleted after a week' : 'Dismissed', icon: 'dismiss', color: 'gray', dimmed: true, rows: [...dismissed, ...CONTENT_TYPES.flatMap((type) => rest.filter((r) => r.skipped && r.type === type))] },
  ]
  return sections.filter((s) => s.rows.length).map((s) => (
    <section key={s.title} aria-label={s.title} className={s.dimmed ? 'dimmed' : undefined}>
      <SectionHeader title={s.title} count={s.rows.length} icon={s.icon} color={s.color} />
      {s.rows.map((r) => <PaperRow key={r.id} row={r} view={view} own={own} />)}
    </section>
  ))
}
