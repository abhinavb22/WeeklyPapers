import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Command } from '../main/menu'
import type { ReaderView } from '../main/reader'
import { MarksPane } from './MarksPane'
import { COLORS, isEditing, ReaderSession, type ColorName, type ReaderState } from './session'

const mac = navigator.platform.startsWith('Mac')
const keys = (other: string, onMac: string) => mac ? onMac : other

/** Windows and Linux; on a Mac the menu bar handles the keys. */
const SHORTCUTS: Record<string, Command> = {
  'ctrl+o': 'open', 'ctrl+s': 'saveFile', 'ctrl+shift+s': 'saveCopy',
  'ctrl+alt+h': 'highlight', 'ctrl+alt+u': 'underline', 'ctrl+alt+m': 'comment', 'ctrl+alt+e': 'erase',
  'ctrl+z': 'undo', 'ctrl+y': 'redo', 'ctrl+shift+z': 'redo',
  'ctrl+-': 'zoomOut', 'ctrl+=': 'zoomIn', 'ctrl++': 'zoomIn', 'ctrl+shift++': 'zoomIn', 'ctrl+0': 'fit',
}

const session = new ReaderSession()

export function Reader() {
  const state = useSyncExternalStore(session.subscribe, () => session.state)
  const scroller = useRef<HTMLElement>(null)
  const pages = useRef<HTMLDivElement>(null)

  useEffect(() => {
    session.attach(scroller.current!, pages.current!)
    window.api.onCommand(session.run)
    window.addEventListener('keydown', (e) => {
      if (session.state.commenting) return
      if (e.key === 'Escape') return session.escape()
      if (mac) return
      // While typing, undo is the field's own, and AltGr (Ctrl+Alt) types characters.
      if (isEditing() && (e.altKey || /^[zy]$/i.test(e.key))) return
      const key = `${e.ctrlKey ? 'ctrl+' : ''}${e.shiftKey ? 'shift+' : ''}${e.altKey ? 'alt+' : ''}${e.key.toLowerCase()}`
      if (!SHORTCUTS[key]) return
      e.preventDefault()
      session.run(SHORTCUTS[key])
    })
  }, [])

  const { view, error } = state
  return (
    <>
      <Toolbar state={state} />
      {view.problem && <div className="banner bad" role="alert">{view.problem}</div>}
      {error && (
        <div id="error" className="banner bad" role="alert">
          <span>{error.message}</span>
          {error.unsaved && <button onClick={() => session.run('saveCopy')}>Save a Copy…</button>}
          {error.unsaved && <button id="error-discard" onClick={() => session.discardAndClose()}>Discard Marks and Close</button>}
        </div>
      )}
      {state.finding && <FindBar finding={state.finding} />}
      <div id="reading">
        <main id="scroller" ref={scroller} tabIndex={0} aria-label="PDF" data-tool={state.tool} hidden={view.stage.at !== 'pdf'}>
          <div id="pages" ref={pages} />
        </main>
        {view.stage.at !== 'pdf' ? <Arriving view={view} /> : state.pane && state.name && <MarksPane session={session} state={state} pane={state.pane} />}
      </div>
      {state.commenting && <CommentDialog comment={'mark' in state.commenting ? state.commenting.mark.comment : ''} />}
    </>
  )
}

function Toolbar({ state }: { state: ReaderState }) {
  const { paper } = state.view
  const button = (command: Command, label: string, title: string, options: { name?: string; pressed?: boolean; off?: boolean } = {}) => (
    <button id={command} title={title} aria-label={options.name} aria-pressed={options.pressed}
      disabled={command !== 'open' && (!state.name || options.off)} onClick={() => session.run(command)}>{label}</button>
  )
  return (
    <header>
      {button('open', 'Open…', `Open another PDF (${keys('Ctrl+O', '⌘O')})`)}
      {paper && button('saveFile', paper.saved ? 'Saved' : 'Save File', `Save in your folder’s Papers, with your marks (${keys('Ctrl+S', '⌘S')})`, { off: paper.saved })}
      {button('saveCopy', 'Save a Copy…', `Save a copy with your marks (${keys('Ctrl+Shift+S', '⇧⌘S')})`)}
      {paper && <button onClick={() => window.api.reader.openInBrowser()} title="Open the paper’s page in your browser">Browser</button>}
      <span className="gap" />
      <select aria-label="Mark colour" value={state.color} onChange={(e) => session.setColor(e.target.value as ColorName)}>
        {Object.keys(COLORS).map((name) => <option key={name}>{name}</option>)}
      </select>
      {button('highlight', 'Highlight', `Highlight (${keys('Ctrl+Alt+H', '⌃⌘H')}). With nothing selected it stays on; Esc turns it off`, { pressed: state.tool === 'highlight' })}
      {button('underline', 'Underline', `Underline (${keys('Ctrl+Alt+U', '⌃⌘U')}). With nothing selected it stays on; Esc turns it off`, { pressed: state.tool === 'underline' })}
      {button('erase', 'Erase', `Erase marks (${keys('Ctrl+Alt+E', '⌃⌘E')}). With nothing selected it stays on: click marks, or select over them`, { pressed: state.tool === 'erase' })}
      {button('comment', 'Comment…', `Comment on the selected text (${keys('Ctrl+Alt+M', '⌃⌘M')})`)}
      {button('undo', '↶', `Undo (${keys('Ctrl+Z', '⌘Z')})`, { name: 'Undo', off: !state.canUndo })}
      {button('redo', '↷', `Redo (${keys('Ctrl+Y', '⇧⌘Z')})`, { name: 'Redo', off: !state.canRedo })}
      <span className="gap" />
      {button('find', 'Find', `Find (${keys('Ctrl+F', '⌘F')})`, { pressed: !!state.finding })}
      {button('columns', 'Columns', 'Read one column at a time', { pressed: state.columns })}
      {button('zoomOut', '−', `Zoom out (${keys('Ctrl+−', '⌘−')})`, { name: 'Zoom out' })}
      {button('fit', 'Fit', `Fit the ${state.columns ? 'column' : 'page'} to the window (${keys('Ctrl+0', '⌘0')})`)}
      {button('zoomIn', '+', `Zoom in (${keys('Ctrl++', '⌘+')})`, { name: 'Zoom in' })}
      {state.name && <output id="zoom">{Math.round(state.zoom * 100)}%</output>}
      <span className="spring" />
      <output id="status" aria-live="polite">{state.status}</output>
      {state.name && <output id="page">Page {state.page + 1} of {state.pageCount}</output>}
      {button('marks', `Marks (${state.marks.length})`, 'Show comments and marks beside the PDF', { pressed: !!state.pane })}
    </header>
  )
}

function FindBar({ finding }: { finding: NonNullable<ReaderState['finding']> }) {
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => field.current!.select(), [finding.focus])
  const { query, count, current, searching } = finding
  return (
    <form id="find-bar" role="search" onSubmit={(e) => { e.preventDefault(); void session.step(1) }}>
      <input ref={field} type="search" aria-label="Find in PDF" placeholder="Find in PDF" autoFocus value={query} onChange={(e) => session.find(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); void session.step(-1) } }} />
      <output id="found" aria-live="polite">{!query.trim() || searching ? '' : count ? `${current + 1} of ${count}` : 'No matches'}</output>
      <button type="button" aria-label="Previous match" title={`Previous (${keys('Ctrl+Shift+G', '⇧⌘G')})`} disabled={!count} onClick={() => session.step(-1)}>↑</button>
      <button aria-label="Next match" title={`Next (${keys('Ctrl+G', '⌘G')})`} disabled={!count}>↓</button>
      <span className="spring" />
      <button type="button" onClick={() => session.closeFind()}>Done</button>
    </form>
  )
}

/** What's shown until there's a PDF. */
function Arriving({ view: { stage, paper } }: { view: ReaderView }) {
  const { reader } = window.api
  const choose = <button onClick={() => reader.choosePdf()}>Use a Downloaded PDF…</button>
  if (stage.at === 'signIn') return <SignIn journal={paper!.journal} choose={choose} />
  return (
    <div id="arriving">
      {stage.at === 'loading' && <p>Loading…</p>}
      {stage.at === 'browser' && (
        <>
          <h2>Opened in your browser</h2>
          <p>{stage.reason}</p>
          <p className="quiet">{stage.until
            ? `Waiting for the PDF in Downloads until ${new Date(stage.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}…`
            : 'Stopped watching Downloads after 5 minutes. Open it again to restart, or add the PDF yourself.'}</p>
          {stage.suggestion && <button className="main" onClick={() => reader.useSuggested()}>Use “{stage.suggestion}”</button>}
          <menu><button onClick={() => reader.openInBrowser()}>Open Again</button>{choose}</menu>
        </>
      )}
      {stage.at === 'error' && (
        <>
          <h2>Couldn’t open this paper</h2>
          <p>{stage.message}</p>
          <menu><button onClick={() => reader.tryAgain()}>Try Again</button><button onClick={() => reader.openInBrowser()}>Open in Browser</button>{choose}</menu>
        </>
      )}
    </div>
  )
}

/** The site itself is drawn by the main process, over the empty area here. */
function SignIn({ journal, choose }: { journal: string; choose: React.ReactNode }) {
  const area = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const place = () => {
      const { x, y, width, height } = area.current!.getBoundingClientRect()
      void window.api.reader.place({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) })
    }
    const observer = new ResizeObserver(place)
    observer.observe(area.current!)
    return () => observer.disconnect()
  }, [])
  return (
    <div id="sign-in">
      <div className="banner">
        <span>This PDF needs a sign-in. Sign in below with your institution or a {journal} account, and the PDF opens here once you have access. On some sites you need to click the PDF button after signing in.</span>
        {choose}
      </div>
      <div id="site" ref={area} />
    </div>
  )
}

function CommentDialog({ comment }: { comment: string }) {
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
        <button value="ok" onClick={() => session.finishComment(true, text)}>OK</button>
      </menu>
    </dialog>
  )
}
