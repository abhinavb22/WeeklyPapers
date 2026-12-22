// The notes beside a PDF: the paper's own note, or a standalone one. Ported from ReaderNotesPane in App/Views/StandaloneNotes.swift.
import { useEffect, useRef, useState } from 'react'
import type { NoteEntry } from '../../core/notes'
import type { PaperNote } from '../../main/notes'
import { Icon } from '../Icon'
import type { ReaderSession } from '../session'
import { PaperDialog, TitleDialog } from './dialogs'
import { NoteEditor, type NoteHandle } from './NoteEditor'

const { notes, menu } = window.api
const LAST = 'lastStandaloneNote'

export function ReaderNotes({ session, paperId, pages, canDetach, out }: { session: ReaderSession; paperId: string; /** Before a page number: "p." */ pages: string; canDetach: boolean; /** In a window of their own. */ out: boolean }) {
  const [own, setOwn] = useState<PaperNote>()
  const [others, setOthers] = useState<NoteEntry[]>([])
  /** The standalone note shown; '' while choosing one; undefined for the paper's own. */
  const [standalone, setStandalone] = useState(session.standalone)
  useEffect(() => { session.standalone = standalone }, [session, standalone])
  const [asking, setAsking] = useState<'title' | 'paper'>()
  const [hint, setHint] = useState('')
  const editor = useRef<NoteHandle>(null)

  useEffect(() => {
    const load = () => void notes.list().then((all) => setOthers(all.filter((n) => !n.linked)))
    void notes.ofPaper().then(setOwn)
    load()
    const stop = [notes.onChanged(load), notes.onRenamed((from, to) => setStandalone((s) => s === from ? to : s))]
    return () => stop.forEach((s) => s())
  }, [paperId])
  useEffect(() => { if (!hint) return; const t = setTimeout(() => setHint(''), 5000); return () => clearTimeout(t) }, [hint])

  if (!own) return null
  const show = (file: string) => { localStorage.setItem(LAST, file); setStandalone(file) }
  const switchTo = () => {
    const last = localStorage.getItem(LAST)
    setStandalone(others.some((n) => n.file === last) ? last! : '')
  }
  const choose = async () => {
    const chosen = await menu([...others.map((n) => n.title), 'New Standalone Note…'])
    if (chosen === others.length) setAsking('title')
    else if (chosen !== undefined) show(others[chosen].file)
  }
  const quote = () => {
    const selected = session.quote()
    if (!selected) return setHint('Select some text in the PDF first, then click the quote button.')
    setHint('')
    if (standalone) editor.current!.insert(`> ${selected.text}\n> — ${own.citation}, ${pages} ${selected.page}\n`)
    else editor.current!.append(`> ${selected.text} (${pages} ${selected.page})\n\n`)
  }
  const addPaper = (reference: string) => {
    if (editor.current!.text().includes(reference)) setHint('That paper is already in this note.')
    else editor.current!.insert(reference)
  }
  return (
    <aside id="notes-pane" aria-label="Notes">
      <div className="note-bar">
        <div className="segments" role="radiogroup" aria-label="Which note">
          <button role="radio" aria-checked={standalone === undefined} onClick={() => setStandalone(undefined)}>This Paper</button>
          <button role="radio" aria-checked={standalone !== undefined} onClick={() => { if (standalone === undefined) switchTo() }}>Standalone</button>
        </div>
        {standalone && <button className="which" title="Choose another standalone note" onClick={choose}><span>{others.find((n) => n.file === standalone)?.title ?? standalone}</span><Icon name="down" /></button>}
        <span className="spring" />
        {canDetach && <button aria-label={out ? 'Put the notes back' : 'Open the notes in their own window'} title={out ? 'Put the notes back beside the PDF' : 'Open in their own window'} onClick={() => out ? session.dockNotes() : session.detachNotes()}><Icon name={out ? 'putBack' : 'popOut'} /></button>}
      </div>
      {hint && <div className="banner" role="status"><span>{hint}</span></div>}
      {standalone === '' ? (
        <div className="note-choice">
          <h2>Which standalone note?</h2>
          <p className="quiet">Notes you keep across papers, such as a theme. Quotes from this PDF go in with the paper’s name and page.</p>
          <button className="main" onClick={() => setAsking('title')}>New Standalone Note…</button>
          <ul className="choices">{others.map((n) => <li key={n.file}><button onClick={() => show(n.file)}><span>{n.title}</span><small>Edited {new Date(n.modified).toLocaleDateString()}</small></button></li>)}</ul>
        </div>
      ) : (
        <NoteEditor key={standalone ?? own.file} file={standalone ?? own.file} template={standalone ? undefined : own.template} paper={standalone ? undefined : paperId} session={session} ref={editor}>
          {standalone && <button aria-label="Add a paper" title="Add this paper, or another from Collections, to the note" onClick={() => setAsking('paper')}><Icon name="bookmark" /></button>}
          <button aria-label="Quote" title="Add the text selected in the PDF as a quote, with its page" onClick={quote}><Icon name="quote" /></button>
        </NoteEditor>
      )}
      {asking === 'title' && <TitleDialog done={(title) => { setAsking(undefined); if (title) void notes.create(title).then((file) => { if (file) show(file) }) }} />}
      {asking === 'paper' && <PaperDialog first={paperId} done={(paper) => { setAsking(undefined); if (paper) addPaper(paper.reference) }} />}
    </aside>
  )
}
