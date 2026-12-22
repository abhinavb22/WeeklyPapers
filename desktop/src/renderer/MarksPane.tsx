// Beside the PDF: comments next to their text, or a list of every mark. Ported from MarksPane in App/Views/WebAndPDF.swift.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { Mark } from '../pdf/types'
import { Icon } from './Icon'
import { KIND_NAMES, type Pane, type ReaderSession, type ReaderState } from './session'

const MIN_WIDTH = 200
const MAX_WIDTH = 460

export function MarksPane({ session, state: { marks, zoom }, pane }: { session: ReaderSession; state: ReaderState; pane: Pane }) {
  const [width, setWidth] = useState(270)
  const comments = marks.filter((m) => m.comment)
  const tab = (id: Pane, label: string) => <button role="tab" aria-selected={pane === id} onClick={() => session.showPane(id)}>{label}</button>
  const resize = (to: number) => setWidth(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, to)))
  return (
    <aside id="marks-pane" aria-label="Marks" style={{ width }}>
      <div className="divider" role="separator" aria-orientation="vertical" aria-label="Pane width" aria-valuenow={width} aria-valuemin={MIN_WIDTH} aria-valuemax={MAX_WIDTH} tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'ArrowLeft') resize(width + 20); if (e.key === 'ArrowRight') resize(width - 20) }}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(innerWidth - e.clientX) }} />
      <div className="tabs" role="tablist">
        {tab('comments', `Comments (${comments.length})`)}
        {tab('marks', `All Marks (${marks.length})`)}
      </div>
      {pane === 'comments'
        ? <Margin session={session} comments={comments} zoom={zoom} />
        : <MarkList session={session} marks={marks} />}
    </aside>
  )
}

const colorOf = ({ color }: Mark) => ({ '--mark': `rgb(${color.join(' ')})` }) as CSSProperties

/** Each comment at the height of its text, moving with it. Ones that would overlap are pushed down. */
function Margin({ session, comments, zoom }: { session: ReaderSession; comments: Mark[]; zoom: number }) {
  const area = useRef<HTMLDivElement>(null)
  const cards = useRef<HTMLDivElement>(null)
  const { viewer } = session
  const ordered = comments.map((mark) => ({ mark, top: viewer.topOf(mark) })).sort((a, b) => a.top - b.top)

  useLayoutEffect(() => {
    let next = -Infinity
    ordered.forEach(({ top }, i) => {
      const card = cards.current!.children[i] as HTMLElement
      const y = Math.max(top - 4, next)
      card.style.top = `${y}px`
      next = y + card.offsetHeight + 8
    })
  })

  useEffect(() => {
    const scroller = document.querySelector('#scroller')!
    const follow = () => {
      const offset = scroller.getBoundingClientRect().top - area.current!.getBoundingClientRect().top
      cards.current!.style.transform = `translateY(${offset - scroller.scrollTop}px)`
    }
    follow()
    scroller.addEventListener('scroll', follow, { passive: true })
    return () => scroller.removeEventListener('scroll', follow)
  }, [zoom])

  return (
    <div id="margin" ref={area}>
      {!comments.length && <p className="quiet">No comments. Select text and click Comment.</p>}
      <div ref={cards}>
        {ordered.map(({ mark }) => (
          <article key={mark.id} className="card" style={colorOf(mark)} onDoubleClick={() => session.edit(mark)} title="Double-click to edit">
            <p>{mark.comment}</p>
            {mark.quote && <q>{mark.quote}</q>}
            <div className="card-actions">
              <button onClick={() => session.edit(mark)}>Edit</button>
              <button onClick={() => session.remove([mark])}>Delete</button>
            </div>
          </article>
        ))}
      </div>
    </div>
  )
}

function MarkList({ session, marks }: { session: ReaderSession; marks: Mark[] }) {
  if (!marks.length) return <p className="quiet">No marks yet. Select text in the PDF, then use Highlight, Underline or Comment.</p>
  return (
    <ul id="mark-list">
      {marks.map((mark) => (
        <li key={mark.id} style={colorOf(mark)}>
          <button className="go" onClick={() => session.goTo(mark)}>
            <small>{KIND_NAMES[mark.kind]} · page {mark.page + 1}</small>
            {mark.quote && <span className="quote">{mark.quote}</span>}
            {mark.comment && <span className="comment">{mark.comment}</span>}
          </button>
          <button className="more" aria-label="Edit or remove" onClick={() => session.markMenu(mark)}><Icon name="more" /></button>
        </li>
      ))}
    </ul>
  )
}
