// Ported from SidebarView in App/Views/ContentView.swift.
import type { JournalID } from '../core/journals'
import { Icon, type IconName } from './Icon'
import { useRemembered } from './remembered'
import { accent } from './Row'

export type Selection = 'weekly' | 'collections' | 'readingList' | 'notes' | JournalID
export interface WeeklyList { id: JournalID; name: string; caption: string; count: number }

const SOURCE_ICONS: Partial<Record<JournalID, IconName>> = { pubmed: 'books', biorxiv: 'page', medrxiv: 'medical', arxiv: 'plainPage' }

export function Sidebar({ current, select, lists, counts, openSettings }: {
  current: Selection; select: (id: Selection) => void; lists: WeeklyList[]
  counts: Record<'weekly' | 'collections' | 'readingList' | 'notes', number>; openSettings: () => void
}) {
  const [open, setOpen] = useRemembered<'1' | '0'>('sidebarWeeklyOpen', '1')
  const main = (id: keyof typeof counts, name: string, icon: IconName, color: string) => (
    <button className="top" aria-current={current === id ? 'page' : undefined} onClick={() => select(id)}>
      <span className="symbol" data-color={color}><Icon name={icon} /></span>
      <span className="name">{name}</span>
      <span className="count">{counts[id] || ''}</span>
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
          <button key={id} className="sub" aria-current={current === id ? 'page' : undefined} title={caption} onClick={() => select(id)}>
            <span className="symbol" data-accent={accent(id)}><Icon name={SOURCE_ICONS[id] ?? 'book'} /></span>
            <span className="name">{name}<small>{caption}</small></span>
            <span className="count">{count || ''}</span>
          </button>
        ))}
        {main('collections', 'Collections', 'collections', 'blue')}
        {main('readingList', 'My reading list', 'checklist', 'red')}
        {main('notes', 'Notes', 'notes', 'orange')}
      </div>
      <button className="settings" title="Settings" onClick={openSettings}><Icon name="gear" />Settings</button>
    </nav>
  )
}
