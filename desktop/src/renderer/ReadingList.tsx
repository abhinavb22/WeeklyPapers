// Ported from App/Views/ReadingListView.swift.
import { useState } from 'react'
import { shortDate } from '../core/papers'
import type { Row } from '../core/weekly'
import { Icon } from './Icon'
import { accent, Empty, RowLabels, SectionHeader, Status } from './Row'

const { weekly, menu } = window.api

/** Shows only the papers with one label. */
export const LabelChoice = ({ labels, chosen, choose }: { labels: string[]; chosen: string; choose: (label: string) => void }) => (
  <select id="reading-label" aria-label="Label" title="Show only papers with this label" value={chosen} onChange={(e) => choose(e.target.value)}>
    <option value="">All papers</option>
    {labels.map((l) => <option key={l}>{l}</option>)}
  </select>
)

/** Unread papers in your order (drag, or Move to Top), then the read ones. */
export function ReadingList({ rows, order, labels, only }: { rows: Row[]; order: string[]; labels: string[]; only: string }) {
  const [dragging, setDragging] = useState<string>()
  const [expanded, setExpanded] = useState<string>()
  if (!order.length) return <Empty icon="checklist" title="Your reading list is empty">In Collections, click the list button next to a paper to add it here.</Empty>
  const byId = new Map(rows.map((r) => [r.id, r]))
  const listed = order.flatMap((id) => byId.get(id) ?? []).filter((r) => !only || r.labels.includes(only))
  const unread = listed.filter((r) => r.reading === 'unread'), read = listed.filter((r) => r.reading === 'read')
  const more = async (r: Row) => {
    const items: [string, () => unknown][] = [
      ['Open', () => weekly.open(r.id)],
      ...(r.reading === 'unread' ? [['Move to Top', () => weekly.moveUnread(r.id)] as [string, () => unknown]] : []),
      [r.reading === 'read' ? 'Mark as Unread' : 'Mark as Read', () => weekly.toggleRead(r.id)],
      ...(r.saved ? [['Show the File', () => weekly.showFile(r.id)] as [string, () => unknown]] : []),
      ['Remove from Reading List', () => weekly.toggleListed(r.id)],
    ]
    const chosen = await menu(items.map(([label]) => label))
    if (chosen !== undefined) items[chosen][1]()
  }
  const item = (r: Row) => (
    <article key={r.id} className="listed" data-id={r.id} draggable={r.reading === 'unread' && !only} onContextMenu={(e) => { e.preventDefault(); void more(r) }}
      onDragStart={() => setDragging(r.id)} onDragEnd={() => setDragging(undefined)}
      onDragOver={(e) => { if (dragging && r.reading === 'unread') e.preventDefault() }}
      onDrop={() => { if (dragging) void weekly.moveUnread(dragging, r.id) }}>
      <input type="checkbox" className="round" aria-label={`Read: ${r.title}`} title={r.reading === 'read' ? 'Mark as unread' : 'Mark as read'} checked={r.reading === 'read'} onChange={() => weekly.toggleRead(r.id)} />
      <div className="paper">
        <h3><button className="title" title="Open the PDF" onClick={() => weekly.open(r.id)}>{r.title}</button></h3>
        <div className="tags">
          <span className="journal" data-accent={accent(r.journal)}>{r.journalName}</span>
          <time>{shortDate(r.date)}</time>
          {!r.saved && <span className="missing">No PDF yet</span>}
          <RowLabels row={r} labels={labels} />
        </div>
        {r.reading === 'unread' && r.mine && <p className="mine folded">{r.mine}</p>}
        {r.reading === 'unread' && r.summary && <p className={expanded === r.id ? 'summary' : 'summary folded'} title={expanded === r.id ? 'Show less' : 'Show the whole abstract'}
          onClick={() => { if (!getSelection()?.toString()) setExpanded(expanded === r.id ? undefined : r.id) }}>{r.summary}</p>}
      </div>
      <div className="actions">
        <Status saved={r.saved} />
        <button aria-label="Take off the list" title="Remove from the reading list (it stays in Collections)" onClick={() => weekly.toggleListed(r.id)}><Icon name="dismiss" /></button>
      </div>
    </article>
  )
  return (
    <>
      <section aria-label="To read">
        <SectionHeader title="To read" count={unread.length} icon="circle" color="red" />
        {unread.map(item)}
        {!unread.length && <p className="footnote">{listed.length || !rows.length ? 'All read. Add more from Collections.' : 'No papers match.'}</p>}
        {unread.length > 1 && !only && <p className="footnote">Drag papers to change the order.</p>}
      </section>
      {read.length > 0 && <section aria-label="Read" className="read">
        <SectionHeader title="Read" count={read.length} icon="ticked" color="gray"><span className="spring" /><button className="link" onClick={() => { for (const r of read) void weekly.toggleListed(r.id) }}>Clear read</button></SectionHeader>
        {read.map(item)}
      </section>}
    </>
  )
}
