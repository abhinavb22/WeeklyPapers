// Ported from SidebarView in App/Views/ContentView.swift.
import type { JournalID } from '../core/journals'
import { Icon, type IconName } from './Icon'
import { useRemembered } from './remembered'
import { accent } from './Row'

export type Selection = 'weekly' | 'collections' | 'readingList' | 'notes' | 'people' | 'imports' | 'weeklyPeople' | JournalID
export interface WeeklyList { id: JournalID | 'weeklyPeople'; name: string; caption: string; count: number }

const SOURCE_ICONS: Partial<Record<WeeklyList['id'], IconName>> = { weeklyPeople: 'people', pubmed: 'books', biorxiv: 'page', medrxiv: 'medical', arxiv: 'plainPage' }

export function Sidebar({ current, select, lists, counts, people, update, openSettings }: {
  current: Selection; select: (id: Selection) => void; lists: WeeklyList[]
  counts: Record<'weekly' | 'collections' | 'readingList' | 'notes' | 'people', number>; people?: string; update?: string; openSettings: () => void
}) {
  const [open, setOpen] = useRemembered<'1' | '0'>('sidebarWeeklyOpen', '1')
  const main = (id: keyof typeof counts | 'imports', name: string, icon: IconName, color: string, caption?: string) => (
    <button className="top" aria-current={current === id ? 'page' : undefined} onClick={() => select(id)}>
      <span className="symbol" data-color={color}><Icon name={icon} /></span>
      <span className="name">{name}{caption && <small>{caption}</small>}</span>
      <span className="count">{(id !== 'imports' && counts[id]) || ''}</span>
    </button>
  )
  return (
    <nav aria-label="Lists">
      <div className="lists">
        <div className="weekly">
          <button className="disclosure" aria-label="Journals and sources" aria-expanded={open === '1'} onClick={() => setOpen(open === '1' ? '0' : '1')}><Icon name="chevron" /></button>
          {main('weekly', 'Weekly', 'weekly', 'blue')}
        </div>
        {open === '1' && lists.map(({ id, name, caption, count }) => (
          <button key={id} className="sub" aria-current={current === id ? 'page' : undefined} title={caption} onClick={() => select(id)}
            onContextMenu={id === 'cell' ? (e) => { e.preventDefault(); void window.api.menu(['Get Full Issue in Browser']).then((chosen) => { if (chosen === 0) { select(id); void window.api.weekly.getFullIssue() } }) } : undefined}>
            <span className="symbol" {...(id === 'weeklyPeople' ? { 'data-color': 'purple' } : { 'data-accent': accent(id) })}><Icon name={SOURCE_ICONS[id] ?? 'book'} /></span>
            <span className="name">{name}<small>{caption}</small></span>
            <span className="count">{count || ''}</span>
          </button>
        ))}
        {main('collections', 'Collections', 'collections', 'blue')}
        {main('readingList', 'My reading list', 'checklist', 'red')}
        {main('notes', 'Notes', 'notes', 'orange')}
        {people && main('people', 'People', 'people', 'purple', people)}
        {main('imports', 'Imports', 'imports', 'indigo')}
      </div>
      {update && <button className="settings update" title={`Weekly Papers ${update} is ready. It’s also installed the next time you quit.`} onClick={() => void window.api.installUpdate()}><Icon name="refresh" />Restart to update</button>}
      <button className="settings" title="Settings" onClick={openSettings}><Icon name="gear" />Settings</button>
    </nav>
  )
}
