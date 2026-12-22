import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { PaperChoice } from '../../main/notes'

function Dialog({ close, children, label }: { close: () => void; children: ReactNode; label: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current!.showModal(), [])
  return <dialog ref={dialog} className="note-dialog" aria-label={label} onClose={close}>{children}</dialog>
}

/** Asks for a note's title. */
export function TitleDialog({ title = '', done }: { title?: string; done: (title?: string) => void }) {
  const [text, setText] = useState(title)
  return (
    <Dialog label={title ? 'Rename note' : 'New note'} close={() => done()}>
      <form method="dialog" onSubmit={(e) => { e.preventDefault(); if (text.trim()) done(text.trim()) }}>
        <label>{title ? 'Rename note' : 'New standalone note'}<input autoFocus placeholder="Title, e.g. a theme across papers" value={text} onChange={(e) => setText(e.target.value)} /></label>
        <menu>
          <span className="spring" />
          <button type="button" onClick={() => done()}>Cancel</button>
          <button className="main" disabled={!text.trim()}>{title ? 'Rename' : 'Create'}</button>
        </menu>
      </form>
    </Dialog>
  )
}

/** Papers from Collections, to mention in a standalone note. first: the paper being read. */
export function PaperDialog({ first, done }: { first?: string; done: (paper?: PaperChoice) => void }) {
  const [papers, setPapers] = useState<PaperChoice[]>([])
  const [search, setSearch] = useState('')
  useEffect(() => { void window.api.notes.papers().then(setPapers) }, [])
  const wanted = search.trim().toLowerCase()
  const shown = papers.filter((p) => `${p.title} ${p.detail}`.toLowerCase().includes(wanted)).sort((a, b) => Number(b.id === first) - Number(a.id === first))
  return (
    <Dialog label="Add a paper" close={() => done()}>
      <label>Add a paper to the note<input type="search" autoFocus placeholder="Search Collections" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      <ul className="choices">
        {shown.slice(0, 100).map((p) => <li key={p.id}><button onClick={() => done(p)}><span>{p.title}</span><small>{p.detail}</small></button></li>)}
        {!shown.length && <li className="quiet">No papers match.</li>}
      </ul>
      <menu><span className="spring" /><button onClick={() => done()}>Cancel</button></menu>
    </Dialog>
  )
}
