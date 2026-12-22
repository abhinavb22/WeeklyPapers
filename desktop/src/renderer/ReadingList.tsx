import { useState } from 'react'
import { Icon } from './Icon'
import type { Row } from '../core/weekly'

const { weekly } = window.api

/** Unread papers in your order (drag, or Move to top), then the read ones. */
export function ReadingList({ rows, order }: { rows: Row[]; order: string[] }) {
  const [dragging, setDragging] = useState<string>()
  const byId = new Map(rows.map((r) => [r.id, r]))
  const listed = order.flatMap((id) => byId.get(id) ?? [])
  const unread = listed.filter((r) => r.reading === 'unread'), read = listed.filter((r) => r.reading === 'read')
  if (!listed.length) return <p className="empty">Nothing here. Add papers from Collections with their list button.</p>
  const item = (r: Row, index: number) => (
    <article key={r.id} data-id={r.id} draggable={r.reading === 'unread'} onContextMenu={(e) => { e.preventDefault(); void weekly.menu(r.id) }}
      onDragStart={() => setDragging(r.id)} onDragEnd={() => setDragging(undefined)}
      onDragOver={(e) => { if (dragging && r.reading === 'unread') e.preventDefault() }}
      onDrop={() => { if (dragging) void weekly.moveUnread(dragging, r.id) }}>
      <input type="checkbox" aria-label={`Read: ${r.title}`} checked={r.reading === 'read'} onChange={() => weekly.toggleRead(r.id)} />
      <div className="paper">
        <p className="tags"><span className="journal">{r.journalName}</span>{!r.saved && <span className="tag">No PDF yet</span>}<time>{r.date}</time></p>
        <h3><button onClick={() => weekly.open(r.id)}>{r.title}</button></h3>
        {r.mine && <p className="mine folded">{r.mine}</p>}
        {r.reading === 'unread' && r.summary && <p className="summary folded">{r.summary}</p>}
      </div>
      <div className="actions">
        {r.reading === 'unread' && index > 0 && <button aria-label="Move to top" title="Move to top" onClick={() => weekly.moveUnread(r.id)}><Icon name="up" /></button>}
        <button aria-label="Take off the list" title="Take off the list" onClick={() => weekly.toggleListed(r.id)}><Icon name="close" /></button>
      </div>
    </article>
  )
  return (
    <>
      {unread.length > 0 && <section aria-label="To read"><h2>To read <span className="count">{unread.length}</span></h2>{unread.map(item)}</section>}
      {read.length > 0 && <section aria-label="Read" className="dimmed"><h2>Read <span className="count">{read.length}</span></h2>{read.map(item)}</section>}
    </>
  )
}
