// One note: Source, Live or Reading, saved as you type. Ported from NotesPane and StandaloneNoteEditor in App/Views/.
import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react'
import { useRemembered } from '../remembered'
import { Icon } from '../Icon'
import { NoteTextEditor } from './editor'
import { NoteFile } from './file'
import { render } from './markdown'
import { changeNotePages } from './notePages'
import type { ReaderSession } from '../session'

const { notes, menu } = window.api
const MODES = { source: 'Source', live: 'Live', reading: 'Reading' }
type Mode = keyof typeof MODES
const TABLE = '| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |'

export interface NoteHandle {
  text: () => string
  /** On lines of its own at the cursor. */
  insert: (block: string) => void
  /** At the end. */
  append: (text: string) => void
}

/** Give it a key per file. paper: the one the note is about, by its id. session: of the reader it's in. children: more buttons. */
export function NoteEditor({ file: name, template, paper, session, children, ref }: { file: string; template?: string; paper?: string; session?: ReaderSession; children?: ReactNode; ref?: Ref<NoteHandle> }) {
  const [mode, setMode] = useRemembered<Mode>('notesMode', 'live')
  const [theme, setTheme] = useRemembered<'day' | 'night'>('notesTheme', matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day')
  const [, redraw] = useState(0)
  const [obsidian, setObsidian] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [told, setTold] = useState<{ text: string; bad?: boolean }>()
  useEffect(() => { if (!told || told.bad) return; const t = setTimeout(() => setTold(undefined), 8000); return () => clearTimeout(t) }, [told])
  const host = useRef<HTMLDivElement>(null)
  const reading = useRef<HTMLDivElement>(null)
  const open = useRef<{ file: NoteFile; editor: NoteTextEditor }>(undefined)
  const firstMode = useRef(mode)

  useEffect(() => {
    const file = new NoteFile(name, template)
    const editor = new NoteTextEditor(host.current!, {
      typed: (text) => file.typed(text), pictures: notes.addPictures, open: (link) => void notes.openLink(link),
    }, firstMode.current !== 'source')
    open.current = { file, editor }
    const changed = () => redraw((n) => n + 1)
    let first = true
    file.onChange = changed
    file.onText = (text) => { editor.setText(text, first); first = false; changed() }
    void notes.hasObsidian().then(setObsidian)
    return () => {
      file.onChange = file.onText = () => {}
      file.close()
      editor.destroy()
    }
  }, [name, template])

  useEffect(() => {
    if (mode === 'reading') reading.current!.replaceChildren(...render(open.current!.file.text))
    else {
      open.current!.editor.setLive(mode === 'live')
      open.current!.editor.measure()
    }
  })

  const edit = (change: (editor: NoteTextEditor) => void) => {
    if (mode === 'reading') setMode('live')
    // Once the editor is showing.
    host.current!.ownerDocument.defaultView!.requestAnimationFrame(() => open.current && change(open.current.editor))
  }
  const insert = (block: string) => edit((e) => e.insertBlock(block))
  useImperativeHandle(ref, () => ({ text: () => open.current?.file.text ?? '', insert, append: (text) => edit((e) => e.append(text)) }))

  const add = async () => {
    const chosen = await menu(['Picture…', 'Table'])
    if (chosen === 1) insert(TABLE)
    const names = chosen === 0 ? await notes.choosePictures() : []
    if (names.length) insert(names.map((n) => `![[${n}]]`).join('\n'))
  }
  const share = async () => {
    const chosen = await menu(['Export as PDF…', ...(paper === undefined ? [] : ['Add Notes to Paper', 'Remove Notes from Paper'])])
    if (chosen === undefined || !open.current) return
    const { file } = open.current
    setTold(undefined)
    setExporting(true)
    try {
      await file.save(false, chosen !== 2)
      const note = { file: name, text: file.text }
      if (chosen > 0) setTold({ text: await changeNotePages({ ...note, paper: paper! }, chosen === 2, session) })
      else {
        const saved = await notes.exportPdf({ ...note, paper }, paper === undefined ? undefined : session?.pageSize)
        if (saved) setTold({ text: `Saved “${saved}”.` })
      }
    } catch (e) {
      setTold({ text: (e as Error).message.replace(/^.*Error: /, ''), bad: true })
    } finally {
      setExporting(false)
    }
  }
  const file = open.current?.file
  return (
    <section className="note" data-notes-theme={theme} aria-label="Note">
      <div className="note-bar">
        <div className="segments" role="radiogroup" aria-label="Notes view">
          {(Object.keys(MODES) as Mode[]).map((m) => <button key={m} role="radio" aria-checked={m === mode} onClick={() => setMode(m)}>{MODES[m]}</button>)}
        </div>
        <span className="spring" />
        {children}
        <button aria-label="Insert" title="Insert a picture or a table. You can also paste or drop pictures into the note" onClick={add}><Icon name="plus" /></button>
        <button aria-label="Export" disabled={exporting || !file?.loaded} title={paper === undefined ? 'Export the note as a PDF' : 'Export the note as a PDF, or add it as pages at the end of the paper’s PDF'} onClick={share}><Icon name="share" /></button>
        <button aria-label={theme === 'night' ? 'Day theme' : 'Night theme'} title={theme === 'night' ? 'Day theme' : 'Night theme'} onClick={() => setTheme(theme === 'night' ? 'day' : 'night')}><Icon name={theme === 'night' ? 'moon' : 'sun'} /></button>
        <button aria-label="Show the file" title="Show the note’s file" onClick={() => file?.showInFolder()}><Icon name="folder" /></button>
        {obsidian && <button aria-label="Open in Obsidian" title="Open in Obsidian (when your folder is an Obsidian vault)" onClick={() => file?.openInObsidian()}><Icon name="gem" /></button>}
      </div>
      {file?.error && <div className="banner bad" role="alert"><span>{file.error}</span></div>}
      {told && <div className={told.bad ? 'banner bad' : 'banner'} role={told.bad ? 'alert' : 'status'}><span>{told.text}</span></div>}
      {file?.theirs !== undefined && (
        <div className="banner" role="alert">
          <span>This note was changed somewhere else while you were typing. Which version do you want to keep?</span>
          <button onClick={() => file.keepMine()}>Mine</button>
          <button onClick={() => file.useTheirs()}>The Other</button>
        </div>
      )}
      <div ref={host} className="note-text" hidden={mode === 'reading' || !file?.loaded} data-mode={mode} />
      {mode === 'reading' && <div ref={reading} className="note-reading reading" onClick={(e) => {
        const link = (e.target as Element).closest<HTMLElement>('[data-href]')?.dataset.href
        if (link) void notes.openLink(link)
      }} />}
    </section>
  )
}
