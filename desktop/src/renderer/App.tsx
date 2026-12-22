import { useEffect, useMemo, useRef, useState } from 'react'
import { JOURNALS, type JournalID } from '../core/journals'
import { CONTENT_TYPES, TYPE_TITLES, type ContentType } from '../core/papers'
import { TOPIC_SOURCES, usesSource, type Row } from '../core/weekly'
import type { View } from '../main/weekly'
import { Icon } from './Icon'
import { LabelBar, LabelPicker, usePaperFilter } from './Labels'
import { NotesPage, notesSubtitle, useNotes } from './notes/NotesPage'
import { undoTyping } from './notes/editor'
import { ReadingList } from './ReadingList'
import { SettingsDialog, type SettingsTab } from './Settings'

type Selection = 'weekly' | 'collections' | 'reading' | 'notes' | JournalID
const { weekly } = window.api

/** The added journals take the colour of their publisher's flagship. */
const accent = (id: JournalID) => {
  if (['nature', 'science', 'cell', 'pubmed', 'biorxiv', 'medrxiv', 'arxiv', 'manual'].includes(id)) return id
  return { nature: 'nature', science: 'science', cellPress: 'cell', other: 'other' }[JOURNALS[id].site]
}

export function App() {
  const [view, setView] = useState<View>()
  const [selection, setSelection] = useState<Selection>('weekly')
  const [topics, setTopics] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [settingsTab, setSettingsTab] = useState<SettingsTab>()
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
  const own = selection === 'collections' || selection === 'reading' || selection === 'notes'
  const current = own || lists.some((l) => l.id === selection) ? selection : 'weekly'
  const inList = own ? view.collection : lists.find((l) => l.id === current)!.rows
  const chosen = topics.filter((id) => settings.topics.some((t) => t.id === id))
  const query = search.trim().toLowerCase()
  const searched = query ? inList.filter((r) => r.text.toLowerCase().includes(query)) : inList
  const base = own ? searched.filter(filter.passes) : chosen.length ? searched.filter((r) => chosen.some((id) => r.topics.includes(id))) : searched
  const rows = base.filter((r) => settings.listTypes.includes(r.type))

  const unread = view.collection.filter((r) => r.reading === 'unread').length
  const item = (id: Selection, name: string, count: number, sub = false) => (
    <button key={id} className={sub ? 'sub' : undefined} aria-current={current === id ? 'page' : undefined} onClick={() => setSelection(id)}>
      {id === 'collections' || id === 'reading' || id === 'notes' ? <Icon name={({ collections: 'bookmark', reading: 'list', notes: 'note' } as const)[id]} /> : <span className="dot" data-accent={sub ? accent(id as JournalID) : undefined} />}
      <span className="name">{name}</span>
      <span className="count">{count || ''}</span>
    </button>
  )

  return (
    <div id="app" data-title-font={settings.titleFont}>
      <nav aria-label="Lists">
        <h2>Weekly</h2>
        {lists.map(({ id, name, rows: all }) => item(id, name, all.filter((r) => !r.dismissed && !r.skipped).length, id !== 'weekly'))}
        <h2>Library</h2>
        {item('collections', 'Collections', view.collection.filter((r) => r.daysLeft === undefined).length)}
        {item('reading', 'My reading list', unread)}
        {item('notes', 'Notes', notes.length)}
        <span className="spring" />
        <button onClick={() => setSettingsTab('journals')}><Icon name="settings" /><span className="name">Settings…</span></button>
      </nav>
      <div id="content">
        <div className="bar" id="title-bar">
          <div className="titles">
            <h1>{current === 'weekly' ? 'Weekly' : current === 'collections' ? 'Collections' : current === 'reading' ? 'My reading list' : current === 'notes' ? 'Notes' : JOURNALS[current].name}</h1>
            <p>{current === 'collections' ? librarySubtitle(view) : current === 'reading' ? `${unread} to read` : current === 'notes' ? notesSubtitle(notes) : subtitle(view, current)}</p>
          </div>
          <span className="spring" />
          <input ref={searchBox} type="search" placeholder="Search" aria-label="Search this list" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button id="refresh" disabled={view.refreshing} onClick={() => weekly.refresh()} title={view.lastRefresh ? `Last checked ${new Date(view.lastRefresh).toLocaleString()}` : undefined}>
            <Icon name="refresh" /> {view.refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
        {current !== 'reading' && current !== 'notes' && <div className="bar" role="group" aria-label="Types">
          {CONTENT_TYPES.map((type) => (
            <Chip key={type} on={settings.listTypes.includes(type)} count={base.filter((r) => r.type === type).length} label={TYPE_TITLES[type].title}
              toggle={() => weekly.change({ listTypes: toggled(settings.listTypes, type) })} />
          ))}
        </div>}
        {current === 'collections' && <LabelBar filter={filter} view={view} />}
        {!own && <div className="bar" role="group" aria-label="Topics">
          {!settings.topics.length && <span className="quiet">No topics yet</span>}
          {settings.topics.map((t) => (
            <Chip key={t.id} on={chosen.includes(t.id)} count={searched.filter((r) => r.topics.includes(t.id)).length} label={t.name}
              toggle={() => setTopics(toggled(chosen, t.id))} />
          ))}
          {chosen.length > 0 && <button className="link" onClick={() => setTopics([])}>Show all</button>}
          <span className="spring" />
          <button className="link" onClick={() => setSettingsTab('topics')}>Edit topics</button>
        </div>}
        {current === 'notes' ? <NotesPage entries={notes} search={search} /> : <main id="list" tabIndex={-1} key={current}>
          {[...(own ? [] : view.errors), ...folderNote(view, own), ...(view.abstractsNote && (current === 'weekly' || current === 'nature') ? [view.abstractsNote] : [])]
            .map((message) => <p key={message} className="notice" role="status">{message}</p>)}
          {current === 'reading' ? <ReadingList rows={searched} order={view.reading} />
            : rows.length ? <Sections rows={rows} view={view} own={own} />
            : <p className="empty">{current === 'collections' ? collectionsEmpty(view) : emptyText(view, current, inList.length > 0, chosen.length > 0 || query !== '')}</p>}
        </main>}
      </div>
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
    { id: 'weekly', name: 'All papers', rows: shown.filter((r) => r.weekly) },
    ...[...issues.map((i) => i.journal), ...sources].map((id) => ({ id, name: JOURNALS[id].name, rows: shown.filter((r) => r.journal === id) })),
  ]
}

function subtitle({ issues, settings }: View, selection: Selection): string {
  const issue = issues.find((i) => i.journal === selection)
  if (issue) return `${issue.label} · ${issue.date}`
  if (selection === 'pubmed') return 'Your topics · last week'
  if (selection !== 'weekly') return `Preprints for your topics · last week · via ${selection === 'arxiv' ? 'arXiv' : 'Europe PMC'}`
  const names = issues.map((i) => `${i.name} ${i.date}`)
  const journals = names.length > 3 ? [...names.slice(0, 3), `${names.length - 3} more`] : names
  return [...journals, ...TOPIC_SOURCES.filter((s) => settings.topics.some((t) => usesSource(settings, s, t))).map((s) => JOURNALS[s].name)].join(' · ')
}

function emptyText(view: View, selection: Selection, hasPapers: boolean, filtered: boolean): string {
  if (hasPapers) return filtered ? 'No papers match the search and topics.' : 'No papers match. Try turning on more types above.'
  if (view.refreshing) return 'Loading this week’s papers…'
  return selection === 'weekly' ? 'No papers yet. Press Refresh to load this week’s issues.' : 'Nothing here this week.'
}

function Chip({ on, label, count, toggle }: { on: boolean; label: string; count: number; toggle: () => void }) {
  return <button className="chip" aria-pressed={on} onClick={toggle}>{label} <span className="count">{count}</span></button>
}

const librarySubtitle = ({ collection }: View) => `${collection.length} ${collection.length === 1 ? 'paper' : 'papers'} · ${collection.filter((r) => r.saved).length} saved`

const collectionsEmpty = ({ collection }: View) => collection.length
  ? 'No papers match these filters.'
  : 'Your collection is empty. Click the bookmark next to a paper in Weekly, or choose a folder the Mac app uses with File ▸ Choose Folder…'

const folderNote = ({ folder }: View, own: boolean) => own && folder?.missing ? [`Your folder can’t be found (${folder.path}), so saved PDFs can’t be opened until it’s back.`] : []

// MARK: The list

function Sections({ rows, view, own }: { rows: Row[]; view: View; own: boolean }) {
  // Collections doesn't care what Weekly set aside.
  if (own) rows = rows.map((r) => ({ ...r, later: false, skipped: false, dismissed: r.daysLeft !== undefined }))
  const later = rows.filter((r) => r.later)
  const dismissed = rows.filter((r) => r.dismissed)
  const rest = rows.filter((r) => !r.later && !r.dismissed)
  const byType = (type: ContentType) => rest.filter((r) => !r.skipped && r.type === type)
  const sections: { title: string; dimmed?: boolean; rows: Row[] }[] = [
    { title: 'Come back later', rows: later },
    ...CONTENT_TYPES.map((type) => ({ title: TYPE_TITLES[type].title, rows: byType(type) })),
    // Dismissed by hand, then skipped by the field filters.
    { title: own ? 'Removed · deleted after a week' : 'Dismissed', dimmed: true, rows: [...dismissed, ...CONTENT_TYPES.flatMap((type) => rest.filter((r) => r.skipped && r.type === type))] },
  ]
  return sections.filter((s) => s.rows.length).map((s) => (
    <section key={s.title} aria-label={s.title} className={s.dimmed ? 'dimmed' : undefined}>
      <h2>{s.title} <span className="count">{s.rows.length}</span></h2>
      {s.rows.map((r) => <PaperRow key={r.id} row={r} view={view} own={own} />)}
    </section>
  ))
}

function PaperRow({ row, view, own }: { row: Row; view: View; own: boolean }) {
  const [labelling, setLabelling] = useState(false)
  const [expanded, setExpanded] = useState(false)
  // A drag that selects text isn't a click.
  const click = (action: () => void) => () => { if (!getSelection()?.toString()) action() }
  const setAside = row.dismissed || (row.skipped && !row.later)
  return (
    <article data-id={row.id} onContextMenu={(e) => { e.preventDefault(); void weekly.menu(row.id) }}>
      <div className="paper">
        <p className="tags">
          <span className="journal" data-accent={accent(row.journal)}>{row.journalName}</span>
          {row.type !== 'research' && <span className="tag">{row.typeLabel}</span>}
          {!own && row.openAccess && <span className="tag">Open access</span>}
          {!own && row.journal === 'pubmed' && <span className="tag">PubMed</span>}
          {own && row.saved && <span className="tag">Saved</span>}
          {row.daysLeft !== undefined && <span className="tag">{row.daysLeft <= 1 ? 'Goes tomorrow' : `Goes in ${row.daysLeft} days`}</span>}
          {own && row.labels.map((l) => <span className="tag label" key={l}>{l.replaceAll(':', ' › ')}</span>)}
          {own && <button className="tag add-label" onClick={() => setLabelling(true)}>+ Label</button>}
          {!own && view.settings.topics.filter((t) => row.topics.includes(t.id)).map((t) => <span className="tag" key={t.id}># {t.name}</span>)}
          <time>{row.date}</time>
        </p>
        <h3><button onClick={click(() => void weekly.open(row.id))} title={row.saved ? 'Open the saved PDF' : 'Get the PDF and read it'}>{row.title}</button></h3>
        {own && row.mine && <p className={expanded ? 'mine' : 'mine folded'} onClick={click(() => setExpanded(!expanded))}>{row.mine}</p>}
        {row.summary && <p className={expanded ? 'summary' : 'summary folded'} title={expanded ? 'Show less' : 'Show all of it'} onClick={click(() => setExpanded(!expanded))}>{row.summary}</p>}
        {row.authors.length > 0 && <p className={expanded ? 'authors' : 'authors folded'}>{row.authors.join(', ')}</p>}
      </div>
      <div className="actions">
        {own ? <>
          <button aria-label="Reading list" aria-pressed={row.reading !== undefined} title={row.reading ? 'Take off my reading list' : 'Add to my reading list'} onClick={() => weekly.toggleListed(row.id)}><Icon name="list" /></button>
          <button aria-label={row.daysLeft === undefined ? 'Remove' : 'Bring back'} title={row.daysLeft === undefined ? 'Remove from Collections in a week' : 'Keep in Collections'} onClick={() => weekly.toggleRemoving(row.id)}>{row.daysLeft === undefined ? <Icon name="close" /> : <Icon name="back" />}</button>
        </> : <>
          <button aria-label="Collect" aria-pressed={row.collected} title={row.collected ? 'Remove from Collections' : 'Add to Collections'} onClick={() => weekly.toggleCollected(row.id)}><Icon name={row.collected ? 'bookmarked' : 'bookmark'} /></button>
          <button aria-label="Come back later" aria-pressed={row.later} title={row.later ? 'Remove from Come back later' : 'Come back later'} onClick={() => weekly.toggleLater(row.id)}><Icon name="later" /></button>
          {setAside
            ? <button aria-label="Bring back" title="Bring this paper back" onClick={() => row.dismissed ? weekly.toggleDismissed(row.id) : weekly.restore(row.id)}><Icon name="back" /></button>
            : <button aria-label="Dismiss" title="Dismiss" onClick={() => weekly.toggleDismissed(row.id)}><Icon name="close" /></button>}
        </>}
        <button aria-label="More" title="More" onClick={() => weekly.menu(row.id)}><Icon name="more" /></button>
      </div>
      {labelling && <LabelPicker title={row.title} labels={view.labels} on={row.labels} close={() => setLabelling(false)} canAdd
        toggle={(label, on) => void weekly.setLabel(row.id, label, on)} />}
    </article>
  )
}
