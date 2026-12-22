import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Command } from '../main/menu'
import type { ReaderView } from '../main/reader'
import { ColumnsIcon, Icon, MarkIcon } from './Icon'
import { MarksPane } from './MarksPane'
import { ReaderNotes } from './notes/ReaderNotes'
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
    // The page number shows while the page moves.
    let still = 0
    const { classList } = scroller.current!.parentElement!
    scroller.current!.addEventListener('scroll', () => {
      classList.add('moving')
      clearTimeout(still)
      still = window.setTimeout(() => classList.remove('moving'), 1200)
    }, { passive: true })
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
        <div className="paper-area" hidden={view.stage.at !== 'pdf'}>
          <main id="scroller" ref={scroller} tabIndex={0} aria-label="PDF" data-tool={state.tool}>
            <div id="pages" ref={pages} />
          </main>
          {state.name && <output id="page">Page {state.page + 1} of {state.pageCount}</output>}
        </div>
        {view.stage.at !== 'pdf' ? <Arriving view={view} /> : state.pane && state.name && <MarksPane session={session} state={state} pane={state.pane} />}
        {view.stage.at === 'pdf' && state.name && state.notes && view.paper && <ReaderNotes session={session} paperId={view.paper.id} />}
      </div>
      {state.commenting && <CommentDialog comment={'mark' in state.commenting ? state.commenting.mark.comment : ''} />}
    </>
  )
}

const rgb = (name: ColorName) => `rgb(${COLORS[name].join(' ')})`

function Toolbar({ state }: { state: ReaderState }) {
  const { paper } = state.view
  const { color, name } = state
  const button = (command: Command, face: ReactNode, label: string, shortcut: string, options: { hint?: string; pressed?: boolean; off?: boolean } = {}) => (
    <button id={command} title={`${label}${shortcut && ` (${shortcut})`}${options.hint ?? ''}`} aria-label={label} aria-pressed={options.pressed}
      disabled={!name || options.off} onClick={() => session.run(command)}>{face}</button>
  )
  const stays = '. With nothing selected it stays on; Esc turns it off'
  return (
    <header className="toolbar">
      <div className="titles">
        <h1>{paper?.title ?? name ?? 'PDF'}</h1>
        <p>{paper && <span>{paper.journal}</span>}<output id="status" aria-live="polite">{state.status}</output></p>
      </div>
      <div className="group">
        <button id="color" popoverTarget="colors" aria-label={`Mark colour: ${color}`} title="Mark colour"><span className="swatch" style={{ background: rgb(color) }} /></button>
        <div id="colors" popover="auto" role="group" aria-label="Mark colour">
          {(Object.keys(COLORS) as ColorName[]).map((c) => (
            <button key={c} aria-label={c} title={c} aria-pressed={c === color} popoverTarget="colors" popoverTargetAction="hide" onClick={() => session.setColor(c)}>
              <span className="swatch" style={{ background: rgb(c) }} />
            </button>
          ))}
        </div>
        {button('highlight', <MarkIcon kind="highlight" color={rgb(color)} />, 'Highlight', keys('Ctrl+Alt+H', '⌃⌘H'), { hint: stays, pressed: state.tool === 'highlight' })}
        {button('underline', <MarkIcon kind="underline" color={rgb(color)} />, 'Underline', keys('Ctrl+Alt+U', '⌃⌘U'), { hint: stays, pressed: state.tool === 'underline' })}
        {button('comment', <Icon name="comment" />, 'Comment', keys('Ctrl+Alt+M', '⌃⌘M'), { hint: ' on the selected text' })}
        {button('erase', <Icon name="erase" />, 'Erase', keys('Ctrl+Alt+E', '⌃⌘E'), { hint: '. With nothing selected it stays on: click marks, or select over them', pressed: state.tool === 'erase' })}
      </div>
      <div className="group">
        {button('undo', <Icon name="back" />, 'Undo', keys('Ctrl+Z', '⌘Z'), { off: !state.canUndo })}
        {button('redo', <Icon name="forward" />, 'Redo', keys('Ctrl+Y', '⇧⌘Z'), { off: !state.canRedo })}
      </div>
      <div className="group">
        {button('columns', <ColumnsIcon on={state.columns} />, state.columns ? 'Page view' : 'Column view', '', { pressed: state.columns })}
        {button('zoomOut', <Icon name="minus" />, 'Zoom out', keys('Ctrl+−', '⌘−'))}
        {button('fit', <output id="zoom">{Math.round(state.zoom * 100)}%</output>, state.columns ? 'Fit column' : 'Fit page', keys('Ctrl+0', '⌘0'))}
        {button('zoomIn', <Icon name="plus" />, 'Zoom in', keys('Ctrl++', '⌘+'))}
      </div>
      <div className="group">
        {button('find', <Icon name="find" />, 'Find', keys('Ctrl+F', '⌘F'), { pressed: !!state.finding })}
        {paper && <button id="browser" aria-label="Open in browser" title="Open the paper’s page in your browser" onClick={() => window.api.reader.openInBrowser()}><Icon name="browser" /></button>}
        {paper && button('saveFile', <><Icon name={paper.saved ? 'saved' : 'save'} /><span>{paper.saved ? 'Saved' : 'Save File'}</span></>, paper.saved ? 'Saved' : 'Save File', keys('Ctrl+S', '⌘S'), { hint: paper.saved ? ' in your folder' : ' in your folder’s Papers, with your marks', off: paper.saved })}
        {paper && button('notes', <Icon name="note" />, 'Notes', keys('Ctrl+Shift+N', '⇧⌘N'), { pressed: state.notes })}
        {button('marks', <><Icon name="pane" />{state.marks.length > 0 && <span className="count">{state.marks.length}</span>}</>, 'Comments and marks', '', { pressed: !!state.pane })}
      </div>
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
      <button type="button" aria-label="Previous match" title={`Previous (${keys('Ctrl+Shift+G', '⇧⌘G')})`} disabled={!count} onClick={() => session.step(-1)}><Icon name="up" /></button>
      <button aria-label="Next match" title={`Next (${keys('Ctrl+G', '⌘G')})`} disabled={!count}><Icon name="down" /></button>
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
function SignIn({ journal, choose }: { journal: string; choose: ReactNode }) {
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
        <button value="ok" className="main" onClick={() => session.finishComment(true, text)}>OK</button>
      </menu>
    </dialog>
  )
}
