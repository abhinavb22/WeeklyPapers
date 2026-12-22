// Ported from App/Views/CitationExportSheet.swift.
import { useEffect, useRef, useState } from 'react'
import { DATA_FORMATS, FORMATS, isStyle, STYLES, type CitationFormat } from '../core/citations'
import type { Row } from '../core/weekly'

const { weekly } = window.api
const count = (n: number) => `${n} citation${n === 1 ? '' : 's'}`

/** shown: the papers in the list now, with its filters. */
export function CitationExport({ shown, all, format, close }: { shown: Row[]; all: Row[]; format: CitationFormat; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current!.showModal(), [])
  const [scope, setScope] = useState<'shown' | 'all'>('shown')
  /** Unticked papers. */
  const [without, setWithout] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  // The list as it was when this opened, so it doesn't move underneath.
  const [lists] = useState({ shown, all })
  const papers = lists[scope]
  const chosen = papers.filter((r) => !without.includes(r.id)).map((r) => r.id)
  const run = async (action: () => Promise<string | undefined>) => {
    setBusy(true)
    setMessage('')
    try { setMessage(await action() ?? '') } finally { setBusy(false) }
  }
  const pick = (to: 'shown' | 'all') => { setScope(to); setWithout([]) }
  return (
    <dialog id="citations" ref={dialog} onClose={close} aria-label="Export citations">
      <h3>Export citations</h3>
      <div className="segments" role="radiogroup" aria-label="Which papers">
        <button role="radio" aria-checked={scope === 'shown'} onClick={() => pick('shown')}>Shown now ({lists.shown.length})</button>
        <button role="radio" aria-checked={scope === 'all'} onClick={() => pick('all')}>All of Collections ({lists.all.length})</button>
      </div>
      <div className="line"><span className="quiet">{chosen.length} of {papers.length} selected</span><span className="spring" />
        <button className="link" onClick={() => setWithout([])}>Select All</button><button className="link" onClick={() => setWithout(papers.map((r) => r.id))}>Select None</button></div>
      <div className="papers">
        {papers.map((r) => (
          <label key={r.id}>
            <input type="checkbox" checked={!without.includes(r.id)} onChange={(e) => setWithout(e.target.checked ? without.filter((id) => id !== r.id) : [...without, r.id])} />
            <span>{r.title}<small>{[r.authors[0] && r.authors[0] + (r.authors.length > 1 ? ' et al.' : ''), r.journalName, r.date.slice(0, 4)].filter(Boolean).join(' · ')}</small></span>
          </label>
        ))}
      </div>
      <label className="format">Format{' '}
        <select value={format} onChange={(e) => weekly.change({ citationFormat: e.target.value as CitationFormat })}>
          <optgroup label="For reference managers">{DATA_FORMATS.map((f) => <option key={f} value={f}>{FORMATS[f].title}</option>)}</optgroup>
          <optgroup label="Reference list">{STYLES.map((f) => <option key={f} value={f}>{FORMATS[f].title}</option>)}</optgroup>
        </select>
      </label>
      <p className="quiet">{isStyle(format)
        ? 'Saved as rich text (.rtf) with italic journal names; Copy puts it on the clipboard for Word and other word processors.'
        : 'Open the saved file with your reference manager (or File ▸ Import in it) to add these papers.'}</p>
      <menu>
        <span role="status">{busy ? 'Getting citation details…' : message}</span>
        <button onClick={() => dialog.current!.close()}>Close</button>
        <button disabled={busy || !chosen.length} onClick={() => run(async () => `Copied ${count(await weekly.copyCitations(chosen, format))}.`)}>Copy</button>
        <button className="main" disabled={busy || !chosen.length} onClick={() => run(async () => { const name = await weekly.saveCitations(chosen, format); return name && `Saved ${count(chosen.length)} to “${name}”.` })}>Save…</button>
      </menu>
    </dialog>
  )
}
