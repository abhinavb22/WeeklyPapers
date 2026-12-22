import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Command } from '../main/menu'
import { COLORS, ReaderSession, type ColorName, type ReaderState } from './session'

const mac = navigator.platform.startsWith('Mac')
const keys = (other: string, onMac: string) => mac ? onMac : other

/** Windows and Linux; on a Mac the menu bar handles the keys. */
const SHORTCUTS: Record<string, Command> = {
  'ctrl+o': 'open', 'ctrl+shift+s': 'saveCopy', 'ctrl+alt+h': 'highlight', 'ctrl+alt+u': 'underline', 'ctrl+alt+m': 'comment',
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
      const key = `${e.ctrlKey ? 'ctrl+' : ''}${e.shiftKey ? 'shift+' : ''}${e.altKey ? 'alt+' : ''}${e.key.toLowerCase()}`
      if (!SHORTCUTS[key]) return
      e.preventDefault()
      session.run(SHORTCUTS[key])
    })
  }, [])

  return (
    <>
      <Toolbar state={state} />
      {state.error && (
        <div id="error" role="alert">
          <span>{state.error.message}</span>
          {state.error.unsaved && <button onClick={() => session.run('saveCopy')}>Save a Copy…</button>}
          {state.error.unsaved && <button id="error-discard" onClick={() => session.discardAndClose()}>Discard Marks and Close</button>}
        </div>
      )}
      <main id="scroller" ref={scroller} tabIndex={0}>
        <div id="pages" ref={pages} />
        {!state.name && <p id="empty">Open a PDF to begin.</p>}
      </main>
      {state.commenting && <CommentDialog comment={'mark' in state.commenting ? state.commenting.mark.comment : undefined} />}
    </>
  )
}

function Toolbar({ state }: { state: ReaderState }) {
  const button = (command: Command, label: string, title: string, name?: string) => (
    <button id={command} title={title} aria-label={name} disabled={!state.name && command !== 'open'}
      aria-pressed={command === 'highlight' || command === 'underline' ? state.tool === command : undefined}
      onClick={() => session.run(command)}>{label}</button>
  )
  return (
    <header>
      {button('open', 'Open…', `Open a PDF (${keys('Ctrl+O', '⌘O')})`)}
      {button('saveCopy', 'Save a Copy…', `Save a copy with your marks (${keys('Ctrl+Shift+S', '⇧⌘S')})`)}
      <span className="gap" />
      {button('highlight', 'Highlight', `Highlight (${keys('Ctrl+Alt+H', '⌃⌘H')}). With nothing selected it stays on; Esc turns it off`)}
      {button('underline', 'Underline', `Underline (${keys('Ctrl+Alt+U', '⌃⌘U')}). With nothing selected it stays on; Esc turns it off`)}
      {button('comment', 'Comment…', `Comment on the selected text (${keys('Ctrl+Alt+M', '⌃⌘M')})`)}
      <select aria-label="Mark colour" value={state.color} onChange={(e) => session.setColor(e.target.value as ColorName)}>
        {Object.keys(COLORS).map((name) => <option key={name}>{name}</option>)}
      </select>
      <span className="gap" />
      {button('zoomOut', '−', `Zoom out (${keys('Ctrl+−', '⌘−')})`, 'Zoom out')}
      {button('fit', 'Fit', `Fit the page width (${keys('Ctrl+0', '⌘0')})`)}
      {button('zoomIn', '+', `Zoom in (${keys('Ctrl++', '⌘+')})`, 'Zoom in')}
      {state.name && <output id="zoom">{Math.round(state.zoom * 100)}%</output>}
      <span className="spring" />
      {state.name && <output id="page">Page {state.page + 1} of {state.pageCount}</output>}
      <output id="status" aria-live="polite">{state.status}</output>
    </header>
  )
}

/** comment is undefined for a new one. */
function CommentDialog({ comment }: { comment?: string }) {
  const [text, setText] = useState(comment ?? '')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current!.showModal(), [])
  return (
    <dialog ref={dialog} onCancel={() => session.finishComment('cancel', text)}>
      <label htmlFor="comment-text">Comment</label>
      <textarea id="comment-text" rows={5} autoFocus value={text} onChange={(e) => setText(e.target.value)} />
      <menu>
        {comment !== undefined && <button onClick={() => session.finishComment('remove', text)}>Remove Mark</button>}
        <span className="spring" />
        <button onClick={() => session.finishComment('cancel', text)}>Cancel</button>
        <button value="ok" onClick={() => session.finishComment('ok', text)}>OK</button>
      </menu>
    </dialog>
  )
}
