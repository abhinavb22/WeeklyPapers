// The reader's panes, and windows of its own for a PDF copy or the notes. Ported from App/Views/PaneLayout.swift and PDFPopOut.swift.
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ColumnsIcon, Icon, MarkIcon } from './Icon'
import { framesOf, kept, LAYOUTS, layoutsFor, rememberLayout, rememberPlaces, type Divider, type Frame, type Layout } from './layouts'
import { useSession, type PdfCopy, type ReaderSession } from './session'

/** Half the gap between panes, which holds a divider. */
const GUTTER = 4

function placed({ left, top, right, bottom }: Frame): CSSProperties {
  const edge = (at: number, end: 0 | 1) => `calc(${(end ? 1 - at : at) * 100}% + ${at === end ? 0 : GUTTER}px)`
  return { left: edge(left, 0), top: edge(top, 0), right: edge(right, 1), bottom: edge(bottom, 1) }
}

export interface Pane { id: string; view: ReactNode }

/** Panes are only moved, never made again, so PDFs keep their page and zoom. shift: "Rotate Panes". */
export function PaneArea({ panes, layout, places, move, shift }: { panes: Pane[]; layout?: Layout; places: [number, number]; move: (places: [number, number]) => void; shift: number }) {
  const area = useRef<HTMLDivElement>(null)
  const { panes: frames, dividers } = layout ? framesOf(layout, places) : { panes: [{ left: 0, top: 0, right: 1, bottom: 1 }], dividers: [] }
  return (
    <div className="panes" ref={area}>
      {panes.map((p, i) => <div className="pane" key={p.id} style={placed(frames[(i + panes.length - shift % panes.length) % panes.length] ?? frames[0])}>{p.view}</div>)}
      {layout && dividers.map((d) => <DividerHandle key={d.moves} divider={d} layout={layout} places={places} area={area} move={move} />)}
    </div>
  )
}

/** Double-click puts it back in its usual place. */
function DividerHandle({ divider: d, layout, places, area, move }: { divider: Divider; layout: Layout; places: [number, number]; area: { current: HTMLDivElement | null }; move: (places: [number, number]) => void }) {
  const set = (to: number, save = false) => {
    const next = kept(layout, d.moves === 0 ? [to, places[1]] : [places[0], to])
    move(next)
    if (save) rememberPlaces(layout, next)
  }
  const step = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -0.02, ArrowUp: -0.02, ArrowRight: 0.02, ArrowDown: 0.02 }[e.key]
    if (by) { e.preventDefault(); set(places[d.moves] + by, true) }
  }
  const at = (e: PointerEvent) => {
    const box = area.current!.getBoundingClientRect()
    return d.vertical ? (e.clientX - box.left) / box.width : (e.clientY - box.top) / box.height
  }
  const half = GUTTER, edge = (x: number, end: 0 | 1) => `calc(${(end ? 1 - x : x) * 100}% + ${x === end ? 0 : half}px)`
  return (
    <div className={d.vertical ? 'divider upright' : 'divider level'} role="separator" aria-label="Resize the panes" aria-orientation={d.vertical ? 'vertical' : 'horizontal'}
      aria-valuenow={Math.round(places[d.moves] * 100)} aria-valuemin={0} aria-valuemax={100} tabIndex={0} title="Drag to resize; double-click to reset"
      style={d.vertical ? { left: `calc(${d.left * 100}% - ${half}px)`, top: edge(d.top, 0), bottom: edge(d.bottom, 1) } : { top: `calc(${d.top * 100}% - ${half}px)`, left: edge(d.left, 0), right: edge(d.right, 1) }}
      onKeyDown={step}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) set(at(e)) }}
      onPointerUp={() => rememberPlaces(layout, places)}
      onDoubleClick={() => { const start: [number, number] = [...LAYOUTS[layout].start]; move(start); rememberPlaces(layout, start) }} />
  )
}

function LayoutIcon({ layout }: { layout: Layout }) {
  return (
    <svg className="icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
      <rect x="2" y="4" width="16" height="12" rx="2" />
      {framesOf(layout, LAYOUTS[layout].start).dividers.map((d) => <line key={d.moves} x1={2 + 16 * d.left} x2={2 + 16 * d.right} y1={4 + 12 * d.top} y2={4 + 12 * d.bottom} />)}
    </svg>
  )
}

/** For the panes open now. */
export function LayoutMenu({ panes, layout, choose, rotate }: { panes: number; layout: Layout; choose: (layout: Layout) => void; rotate: () => void }) {
  return (
    <>
      <button id="layout" popoverTarget="layouts" aria-label={`Pane layout: ${LAYOUTS[layout].title}`} title="Pane layout"><LayoutIcon layout={layout} /></button>
      <div id="layouts" popover="auto" role="group" aria-label="Pane layout">
        {layoutsFor(panes).map((l) => (
          <button key={l} aria-pressed={l === layout} popoverTarget="layouts" popoverTargetAction="hide" onClick={() => { rememberLayout(l); choose(l) }}><LayoutIcon layout={l} />{LAYOUTS[l].title}</button>
        ))}
        <button popoverTarget="layouts" popoverTargetAction="hide" onClick={rotate}><Icon name="refresh" />Rotate Panes</button>
      </div>
    </>
  )
}

// MARK: Copies of the PDF

/** The same document, with a page and zoom of its own. */
function CopyView({ session, copy }: { session: ReaderSession; copy: PdfCopy }) {
  const scroller = useRef<HTMLElement>(null), pages = useRef<HTMLDivElement>(null)
  const { tool } = useSession(session)
  useEffect(() => session.openCopy(copy.id, scroller.current!, pages.current!), [session, copy.id])
  return <main className="scroller" ref={scroller} tabIndex={0} aria-label="PDF copy" data-tool={tool}><div className="pages" ref={pages} /></main>
}

export function CopyPane({ session, copy }: { session: ReaderSession; copy: PdfCopy }) {
  return (
    <div className="paper-area copy">
      <CopyView session={session} copy={copy} />
      <div className="corner">
        <button aria-label="Open this copy in its own window" title="Open in its own window" onClick={() => session.popOut(copy.id)}><Icon name="popOut" /></button>
        <button aria-label="Close this copy" title="Close" onClick={() => session.closeCopy(copy.id)}><Icon name="close" /></button>
      </div>
    </div>
  )
}

/** Its own window, with the reader's main tools. Closes with the reader, which does the saving. */
export function CopyWindow({ session, copy, title }: { session: ReaderSession; copy: PdfCopy; title: string }) {
  const { tool, status, commenting, looks } = useSession(session)
  const look = looks[copy.id] ?? { zoom: 1, fitting: true, columns: false }
  const run = (command: Parameters<ReaderSession['run']>[0]) => () => { session.use(copy.id); session.run(command) }
  return (
    <PopOut name={`copy-${copy.id}`} title={title} session={session} opened={() => session.use(copy.id)} closed={() => session.closeCopy(copy.id)}>
      <header className="toolbar">
        <div className="titles"><h1>{title}</h1><p>{status}</p></div>
        <div className="group">
          <button aria-label="Highlight" title="Highlight" aria-pressed={tool === 'highlight'} data-tool-on={tool === 'highlight' || undefined} onClick={run('highlight')}><MarkIcon kind="highlight" /></button>
          <button aria-label="Underline" title="Underline" aria-pressed={tool === 'underline'} data-tool-on={tool === 'underline' || undefined} onClick={run('underline')}><MarkIcon kind="underline" /></button>
          <button aria-label="Erase" title="Erase" aria-pressed={tool === 'erase'} data-tool-on={tool === 'erase' || undefined} onClick={run('erase')}><Icon name="erase" /></button>
          <button aria-label="Comment" title="Comment on the selected text" onClick={run('comment')}><Icon name="comment" /></button>
          <button aria-label={look.columns ? 'Page view' : 'Column view'} title={look.columns ? 'Page view' : 'Column view'} onClick={run('columns')}><ColumnsIcon on={look.columns} /></button>
        </div>
        <div className="group">
          <button aria-label="Zoom out" title="Zoom out" onClick={run('zoomOut')}><Icon name="zoomOut" /></button>
          <button className="zoom-level" title={look.columns ? 'Fit column' : 'Fit page'} onClick={run('fit')}>{look.fitting ? look.columns ? 'Column' : 'Fit' : `${Math.round(look.zoom * 100)}%`}</button>
          <button aria-label="Zoom in" title="Zoom in" onClick={run('zoomIn')}><Icon name="zoomIn" /></button>
        </div>
      </header>
      <CopyView session={session} copy={copy} />
      {commenting?.copy === copy.id && <CommentDialog session={session} />}
    </PopOut>
  )
}

/** In the window whose text it's about. */
export function CommentDialog({ session }: { session: ReaderSession }) {
  const { commenting } = session.state
  const comment = commenting && 'mark' in commenting ? commenting.mark.comment : ''
  const [text, setText] = useState(comment)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current!.showModal(), [])
  return (
    <dialog ref={dialog} onCancel={() => session.finishComment(false, text)}>
      <label htmlFor="comment-text">{comment ? 'Edit comment' : 'Comment'}</label>
      <textarea id="comment-text" rows={5} autoFocus value={text} onChange={(e) => setText(e.target.value)} />
      <menu>
        <span className="spring" />
        <button onClick={() => session.finishComment(false, text)}>Cancel</button>
        <button value="ok" className="main" onClick={() => session.finishComment(true, text)}>OK</button>
      </menu>
    </dialog>
  )
}

// MARK: Windows

/** A window drawn by this page, so what's in it shares the reader's PDF and notes. The main process places it (popOutWindow). */
export function PopOut({ name, title, session, opened, closed, children }: { name: string; title: string; session: ReaderSession; opened?: () => void; closed: () => void; children: ReactNode }) {
  const [shown, setShown] = useState<Window>()
  const latest = useRef({ opened, closed })
  useEffect(() => { latest.current = { opened, closed } })
  useEffect(() => {
    const child = window.open('about:blank', name)
    if (!child) return latest.current.closed()
    const page = child.document
    const styled: Promise<unknown>[] = []
    for (const style of document.querySelectorAll<HTMLElement>('link[rel=stylesheet], style')) {
      const copy = page.importNode(style, true)
      if (style instanceof HTMLLinkElement) {
        (copy as HTMLLinkElement).href = style.href   // the address in full
        styled.push(new Promise((done) => { copy.onload = copy.onerror = done }))
      }
      page.head.append(copy)
    }
    const root = page.createElement('div')
    root.id = 'root'
    page.body.append(root)
    const stop = session.listen(child, () => latest.current.opened?.())
    let open = true
    // Closed by hand: what's in it is put away while its page is still there.
    child.addEventListener('beforeunload', () => { if (open) { open = false; latest.current.closed() } })
    // Without its styles a PDF can't scroll to its place.
    void Promise.all(styled).then(() => { if (open) setShown(child) })
    return () => { open = false; stop(); child.close() }
  }, [name, session])
  useEffect(() => { if (shown) shown.document.title = title }, [shown, title])
  return shown ? createPortal(children, shown.document.getElementById('root')!) : null
}
