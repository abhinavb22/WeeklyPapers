// Every note, with the chosen one beside the list. Ported from App/Views/NotesListView.swift.
import { useEffect, useRef, useState } from 'react'
import type { NoteEntry } from '../../core/notes'
import { shortDate } from '../../core/papers'
import { Edge } from '../Edge'
import { Icon } from '../Icon'
import { useRemembered } from '../remembered'
import { accent, Empty } from '../Row'
import { PaperDialog, TitleDialog } from './dialogs'
import { NoteEditor, type NoteHandle } from './NoteEditor'

const { notes, menu, weekly } = window.api
const KINDS = { all: 'All', linked: 'Linked', standalone: 'Standalone' }
type Kind = keyof typeof KINDS

export function useNotes(): NoteEntry[] {
  const [entries, setEntries] = useState<NoteEntry[]>([])
  useEffect(() => {
    const load = () => void notes.list().then(setEntries)
    load()
    return notes.onChanged(load)
  }, [])
  return entries
}

export const notesSubtitle = (all: NoteEntry[]) => {
  const linked = all.filter((n) => n.linked).length
  return `${all.length} ${all.length === 1 ? 'note' : 'notes'} · ${linked} linked · ${all.length - linked} standalone`
}

export function NotesPage({ entries, search }: { entries: NoteEntry[]; search: string }) {
  const [kind, setKind] = useRemembered<Kind>('notesFilter', 'all')
  const [selected, setSelected] = useRemembered<string>('notesListSelection', '')
  const [width, setWidth] = useState(Number(localStorage.getItem('notesListWidth')) || 330)
  /** The title dialog: '' for a new note, or the file to rename. */
  const [naming, setNaming] = useState<string>()
  const [addingPaper, setAddingPaper] = useState(false)
  const editor = useRef<NoteHandle>(null)
  const latest = useRef(selected)
  useEffect(() => { latest.current = selected })
  useEffect(() => notes.onRenamed((from, to) => { if (from === latest.current) setSelected(to) }), [setSelected])

  const query = search.trim().toLowerCase()
  const shown = entries.filter((n) => (kind === 'all' || n.linked === (kind === 'linked')) && `${n.title} ${n.text}`.toLowerCase().includes(query))
  const open = entries.find((n) => n.file === selected)
  const remove = async (n: NoteEntry) => { if (await notes.remove(n.file) && n.file === selected) setSelected('') }
  const more = async (n: NoteEntry) => {
    const items: [string, () => unknown][] = [
      ...(n.paperId ? [['Open Paper', () => weekly.open(n.paperId!)] as [string, () => unknown]] : []),
      ['Show the File', () => notes.show(n.file)],
      ...(await notes.hasObsidian() ? [['Open in Obsidian', () => notes.openInObsidian(n.file)] as [string, () => unknown]] : []),
      ...(n.linked ? [] : [['Rename…', () => setNaming(n.file)] as [string, () => unknown]]),
      ['Move to Trash…', () => remove(n)],
    ]
    const chosen = await menu(items.map(([label]) => label))
    if (chosen !== undefined) items[chosen][1]()
  }
  const named = async (title?: string) => {
    const file = naming
    setNaming(undefined)
    if (!title) return
    const result = file ? await notes.rename(file, title) : await notes.create(title)
    if (result && !file) {
      if (kind === 'linked') setKind('all')
      setSelected(result)
    }
  }
  return (
    <div id="notes-page">
      <div id="notes-list" style={{ width }}>
        <Edge side="right" label="List width" width={width} min={240} max={560} resize={(w) => { setWidth(w); localStorage.setItem('notesListWidth', String(w)) }} />
        <div className="note-bar">
          <div className="segments" role="radiogroup" aria-label="Which notes">
            {(Object.keys(KINDS) as Kind[]).map((k) => <button key={k} role="radio" aria-checked={k === kind} onClick={() => setKind(k)}>{KINDS[k]}</button>)}
          </div>
          <span className="spring" />
          <button id="new-note" title="New standalone note: not tied to one paper" onClick={() => setNaming('')}><Icon name="plus" /> New</button>
        </div>
        <ul>
          {shown.map((n) => (
            <li key={n.file} aria-current={n.file === selected || undefined} onContextMenu={(e) => { e.preventDefault(); void more(n) }}>
              <button className="open-note" onClick={() => setSelected(n.file)}>
                <span className="note-title">{n.title}</span>
                <small>{n.journal && <b data-accent={n.source && accent(n.source)}>{n.journal}</b>}{n.date && shortDate(n.date)}{n.linked ? !n.paperId && <span className="missing">Paper not in app</span> : <b className="standalone"><Icon name="note" />Standalone</b>}<time title={`Edited ${new Date(n.modified).toLocaleString()}`}>{ago(n.modified)}</time></small>
                {n.snippet && <span className={n.summarised ? 'snippet mine' : 'snippet'}>{n.snippet}</span>}
              </button>
              {n.paperId && <button className="pdf" title="Open the paper" onClick={() => weekly.open(n.paperId!)}><Icon name="book" />PDF</button>}
              <button className="more" aria-label="More" onClick={() => more(n)}><Icon name="more" /></button>
            </li>
          ))}
        </ul>
        {!shown.length && (query || entries.length ? <Empty icon="notes" title={query ? 'No notes match' : 'None of this kind yet'} /> : <Empty icon="notes" title="No notes yet">Open a paper and click Notes, or make a standalone note.</Empty>)}
      </div>
      {open ? (
        <NoteEditor key={open.file} file={open.file} paper={open.paperId} ref={editor}>
          {!open.linked && <button aria-label="Add a paper" title="Add a paper from Collections to the note" onClick={() => setAddingPaper(true)}><Icon name="bookmark" /></button>}
        </NoteEditor>
      ) : <Empty icon="note" title="Choose a note">Click a note on the left to read or edit it.</Empty>}
      {naming !== undefined && <TitleDialog title={entries.find((n) => n.file === naming)?.title} done={named} />}
      {addingPaper && <PaperDialog done={(paper) => { setAddingPaper(false); if (paper && !editor.current!.text().includes(paper.reference)) editor.current!.insert(paper.reference) }} />}
    </div>
  )
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'short' })
function ago(time: number): string {
  const minutes = (time - Date.now()) / 60_000
  if (minutes > -1) return 'now'
  if (minutes > -60) return relative.format(Math.round(minutes), 'minute')
  if (minutes > -1440) return relative.format(Math.round(minutes / 60), 'hour')
  return relative.format(Math.round(minutes / 1440), 'day')
}
