import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Command } from '../main/menu'
import type { ReaderView } from '../main/reader'
import { SupplementButton } from './Files'
import { Watching } from './FullIssue'
import { ColumnsIcon, Icon, MarkIcon } from './Icon'
import { LabelPicker } from './Labels'
import { MarksPane } from './MarksPane'
import { ReaderNotes } from './notes/ReaderNotes'
import { CommentDialog, CopyPane, CopyWindow, LayoutMenu, PaneArea, PopOut, type Pane } from './Panes'
import { MOST_PANES, rememberedLayout, rememberedPlaces, type Layout } from './layouts'
import { COLORS, ReaderSession, useSession, type ColorName, type ReaderState } from './session'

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
  const state = useSession(session)
  const scroller = useRef<HTMLElement>(null)
  const pages = useRef<HTMLDivElement>(null)
  const [labelling, setLabelling] = useState(false)
  const [layouts, setLayouts] = useState<Record<number, Layout>>({ 2: rememberedLayout(2), 3: rememberedLayout(3) })
  /** Where dividers were dragged to, by layout. */
  const [places, setPlaces] = useState<Partial<Record<Layout, [number, number]>>>({})
  const [shift, setShift] = useState(0)
  const [notesOver, setNotesOver] = useState(false)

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
    window.api.reader.onNotesOver(setNotesOver)
    session.onKey = (e) => {
      if (session.state.commenting) return
      if (e.key === 'Escape') return session.escape()
      if (mac) return
      // While typing, undo is the field's own, and AltGr (Ctrl+Alt) types characters.
      if (session.isTyping() && (e.altKey || /^[zy]$/i.test(e.key))) return
      const key = `${e.ctrlKey ? 'ctrl+' : ''}${e.shiftKey ? 'shift+' : ''}${e.altKey ? 'alt+' : ''}${e.key.toLowerCase()}`
      if (!SHORTCUTS[key]) return
      e.preventDefault()
      session.run(SHORTCUTS[key])
    }
  }, [])

  const { view, error, copies } = state
  const open = view.stage.at === 'pdf' && !!state.name
  const panes = open ? session.paneCount : 1
  const layout = panes > 1 ? layouts[panes] : undefined
  const notes = open && state.notes && view.paper
    && <ReaderNotes session={session} paperId={view.paper.id} pages={view.supplement ? `${view.supplement.pages} p.` : 'p.'} canDetach={!view.supplement} out={state.notesOut} />
  const title = view.supplement?.name ?? view.paper?.title ?? state.name ?? 'PDF'
  const shown: Pane[] = [
    { id: 'pdf', view: (
      <>
        <div className="paper-area" hidden={view.stage.at !== 'pdf'}>
          <main id="scroller" className="scroller" ref={scroller} tabIndex={0} aria-label="PDF" data-tool={state.tool}>
            <div id="pages" className="pages" ref={pages} />
          </main>
          {state.name && <output id="page" className="page-number">Page {state.page + 1} of {state.pageCount}</output>}
        </div>
        {view.stage.at !== 'pdf' ? <Arriving view={view} /> : state.pane && state.name && <MarksPane session={session} state={state} pane={state.pane} />}
      </>
    ) },
    ...(open ? copies.filter((c) => !c.popped).map((c) => ({ id: c.id, view: <CopyPane session={session} copy={c} /> })) : []),
    ...(notes && !state.notesOut ? [{ id: 'notes', view: notes }] : []),
  ]
  return (
    <>
      <Toolbar state={state} labelling={labelling} label={() => setLabelling(true)}
        layout={layout && <LayoutMenu panes={panes} layout={layout} choose={(l) => setLayouts({ ...layouts, [panes]: l })} rotate={() => setShift(shift + 1)} />} />
      {labelling && view.paper && <LabelPicker title="Labels" labels={view.labels} on={view.paper.labels} close={() => setLabelling(false)} canAdd
        toggle={(l, on) => void window.api.weekly.setLabel(view.paper!.id, l, on)} />}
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
        <PaneArea panes={shown} layout={layout} shift={shift} places={layout ? places[layout] ?? rememberedPlaces(layout) : [0.5, 0.5]} move={(to) => setPlaces({ ...places, [layout!]: to })} />
        {notesOver && <div id="put-back"><span>Hold it here to put the notes back</span></div>}
      </div>
      {open && copies.filter((c) => c.popped).map((c) => <CopyWindow key={c.id} session={session} copy={c} title={title} />)}
      {notes && state.notesOut && <PopOut name="notes" title={`Notes: ${title}`} session={session} closed={() => session.dockNotes()}>{notes}</PopOut>}
      {state.commenting && !state.commenting.copy && <CommentDialog session={session} />}
    </>
  )
}

const rgb = (name: ColorName) => `rgb(${COLORS[name].join(' ')})`

/** In the order of the Swift app's. label opens the label list. */
function Toolbar({ state, labelling, label, layout }: { state: ReaderState; labelling: boolean; label: () => void; layout?: ReactNode }) {
  const { paper, supplement } = state.view
  const { color, name } = state
  const button = (command: Command, face: ReactNode, label: string, shortcut: string, options: { hint?: string; pressed?: boolean; off?: boolean } = {}) => (
    <button id={command} title={`${label}${shortcut && ` (${shortcut})`}${options.hint ?? ''}`} aria-label={label} aria-pressed={options.pressed}
      disabled={!name || options.off} onClick={() => session.run(command)}>{face}</button>
  )
  const stays = '. With nothing selected it stays on; Esc turns it off'
  const { api } = window
  const savedMenu = async () => {
    const chosen = await api.menu(['Labels…', mac ? 'Show in Finder' : 'Show in Folder', 'Remove from Saved (keep in Collections)'])
    if (chosen === 0) label()
    if (chosen === 1) void api.weekly.showFile(paper!.id)
    if (chosen === 2) void session.unsave()
  }
  return (
    <header className="toolbar">
      <div className="titles">
        <h1>{supplement?.name ?? paper?.title ?? name ?? 'PDF'}</h1>
        <p>{paper && <span>{supplement ? `Supplementary · ${paper.title}` : `${paper.journal} · ${paper.type}`}</span>}<output id="status" aria-live="polite">{state.status}</output></p>
      </div>
      {name && <>
        <div className="group">
          <button id="color" popoverTarget="colors" aria-label={`Mark colour: ${color}`} title="Mark colour"><span className="swatch" style={{ background: rgb(color) }} /><Icon name="down" /></button>
          <div id="colors" popover="auto" role="group" aria-label="Mark colour">
            {(Object.keys(COLORS) as ColorName[]).map((c) => (
              <button key={c} aria-label={c} title={c} aria-pressed={c === color} popoverTarget="colors" popoverTargetAction="hide" onClick={() => session.setColor(c)}>
                <span className="swatch" style={{ background: rgb(c) }} />
              </button>
            ))}
          </div>
        </div>
        <div className="group">
          {button('highlight', <MarkIcon kind="highlight" />, 'Highlight', keys('Ctrl+Alt+H', '⌃⌘H'), { hint: stays, pressed: state.tool === 'highlight' })}
          {button('underline', <MarkIcon kind="underline" />, 'Underline', keys('Ctrl+Alt+U', '⌃⌘U'), { hint: stays, pressed: state.tool === 'underline' })}
          {button('erase', <Icon name="erase" />, 'Erase', keys('Ctrl+Alt+E', '⌃⌘E'), { hint: '. With nothing selected it stays on: click marks, or select over them', pressed: state.tool === 'erase' })}
          {button('undo', <Icon name="back" />, 'Undo', keys('Ctrl+Z', '⌘Z'), { off: !state.canUndo })}
          {button('comment', <Icon name="comment" />, 'Comment', keys('Ctrl+Alt+M', '⌃⌘M'), { hint: ' on the selected text' })}
          {button('find', <Icon name="find" />, 'Find', keys('Ctrl+F', '⌘F'))}
          {button('columns', <ColumnsIcon on={state.columns} />, state.columns ? 'Page view' : 'Column view', '')}
        </div>
        <div className="group">
          {button('zoomOut', <Icon name="zoomOut" />, 'Zoom out', keys('Ctrl+−', '⌘−'))}
          {button('fit', <output id="zoom">{state.fitting ? state.columns ? 'Column' : 'Fit' : `${Math.round(state.zoom * 100)}%`}</output>, state.columns ? 'Fit column' : 'Fit page', keys('Ctrl+0', '⌘0'))}
          {button('zoomIn', <Icon name="zoomIn" />, 'Zoom in', keys('Ctrl++', '⌘+'))}
        </div>
        <div className="group">
          <button id="add-pane" aria-label="Add a PDF pane" title={session.paneCount < MOST_PANES ? 'Show the PDF in another pane, at a page and zoom of its own' : 'Three panes are the most'} disabled={session.paneCount >= MOST_PANES} onClick={() => session.addCopy()}><Icon name="addPane" /></button>
          {layout}
        </div>
        {paper && <div className={state.notes ? 'group on' : 'group'}>{button('notes', <Icon name="note" />, 'Notes', keys('Ctrl+Shift+N', '⇧⌘N'), { pressed: state.notes })}</div>}
      </>}
      {paper && supplement && <div className="group"><button id="main-paper" title={`Open the paper: ${paper.title}`} onClick={() => api.weekly.open(paper.id)}><Icon name="page" /><span>Main Paper</span></button></div>}
      {paper && !supplement && !paper.saved && <div className="group">
        <button id="collect" aria-label="Collect" aria-pressed={paper.collected} title={paper.collected ? 'Remove from Collections' : 'Add to Collections'} onClick={() => api.weekly.toggleCollected(paper.id)}><Icon name={paper.collected ? 'bookmarked' : 'bookmark'} /></button>
      </div>}
      {paper && !supplement && <div className="group">
        {paper.saved
          ? <button id="saveFile" aria-haspopup="menu" aria-expanded={labelling} title="Saved in your folder. Labels, or remove" onClick={() => void savedMenu()}><Icon name="ticked" /><span>Saved</span><Icon name="down" /></button>
          : button('saveFile', <><Icon name="save" /><span>Save File</span></>, 'Save File', keys('Ctrl+S', '⌘S'), { hint: ' in your folder’s Papers, with your marks' })}
      </div>}
      {paper && <div className="group"><SupplementButton id={paper.id} supplements={paper.supplements} className={paper.supplements.length ? 'has' : ''}><Icon name="clip" />{paper.supplements.length > 1 && <span>{paper.supplements.length}</span>}</SupplementButton></div>}
      {(paper || name) && <div className="group">
        {paper && <button id="browser" aria-label="Open in browser" title="Open on the publisher’s site" onClick={() => api.reader.openInBrowser()}><Icon name="compass" /></button>}
        {name && button('marks', <Icon name="pane" />, `Comments and highlights (${state.marks.length})`, '', { pressed: !!state.pane })}
      </div>}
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
function Arriving({ view: { stage, paper, supplement, fullIssue } }: { view: ReaderView }) {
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
          {fullIssue && <>
            <hr />
            <p className="quiet">Reading several papers from Cell? Download the whole issue once, with “Download full issue” on Cell’s page, and those in it open here directly for 30 days.</p>
            <menu>{fullIssue.until ? <Watching until={fullIssue.until} /> : <button onClick={() => window.api.weekly.getFullIssue()}>Get the Full Issue in Your Browser</button>}</menu>
          </>}
        </>
      )}
      {stage.at === 'error' && (
        <>
          <h2>Couldn’t open this paper</h2>
          <p>{stage.message}</p>
          <menu hidden={!!supplement}><button onClick={() => reader.tryAgain()}>Try Again</button><button onClick={() => reader.openInBrowser()}>Open in Browser</button>{choose}</menu>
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
