import { useEffect, useRef, useState } from 'react'
import { isInside } from '../core/collection'
import type { Row } from '../core/weekly'
import type { View } from '../main/weekly'

const { weekly } = window.api
export const labelText = (label: string) => label.replaceAll(':', ' › ')

/** What Collections is narrowed to. A group shows the papers in every label inside it. */
export function usePaperFilter(known: string[]) {
  const [savedOnly, setSavedOnly] = useState(false)
  const [noLabel, setNoLabel] = useState(false)
  const [matchAll, setMatchAll] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const labels = picked.filter((l) => known.includes(l))
  const passes = (r: Row) => {
    if (savedOnly && !r.saved) return false
    if (noLabel) return r.labels.length === 0
    const has = (label: string) => r.labels.some((l) => isInside(l, label))
    return !labels.length || (matchAll ? labels.every(has) : labels.some(has))
  }
  return {
    savedOnly, noLabel, matchAll, labels, passes,
    toggleSaved: () => setSavedOnly(!savedOnly),
    toggleNoLabel: () => { setNoLabel(!noLabel); setPicked([]) },
    setMatchAll,
    setLabel: (label: string, on: boolean) => { setNoLabel(false); setPicked(on ? [...labels, label] : labels.filter((l) => l !== label)) },
    clear: () => { setSavedOnly(false); setNoLabel(false); setPicked([]) },
  }
}

export function LabelBar({ filter, view }: { filter: ReturnType<typeof usePaperFilter>; view: View }) {
  const [picking, setPicking] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const count = (label: string) => view.collection.filter((r) => r.labels.some((l) => isInside(l, label))).length
  const only = filter.labels.length === 1 ? filter.labels[0] : undefined
  return (
    <div className="bar" role="group" aria-label="Labels">
      <button className="chip" aria-pressed={filter.savedOnly} onClick={filter.toggleSaved}>Saved <span className="count">{view.collection.filter((r) => r.saved).length}</span></button>
      <button className="chip" aria-pressed={filter.noLabel} onClick={filter.toggleNoLabel}>No label <span className="count">{view.collection.filter((r) => !r.labels.length).length}</span></button>
      {filter.labels.map((l) => (
        <button key={l} className="chip" aria-pressed title="Stop filtering by this label" onClick={() => filter.setLabel(l, false)}>{labelText(l)} <span className="count">{count(l)}</span> ✕</button>
      ))}
      <button className="chip" id="filter-labels" onClick={() => setPicking(true)}>+ Filter by label</button>
      {filter.labels.length > 1 && (
        <select aria-label="Papers must have" value={filter.matchAll ? 'all' : 'any'} onChange={(e) => filter.setMatchAll(e.target.value === 'all')}>
          <option value="any">Any of them</option>
          <option value="all">All of them</option>
        </select>
      )}
      {(filter.savedOnly || filter.noLabel || filter.labels.length > 0) && <button className="link" onClick={filter.clear}>Clear</button>}
      <span className="spring" />
      {only && <button className="link" onClick={() => setRenaming(true)}>Rename label…</button>}
      {only && <button className="link" onClick={() => weekly.deleteLabel(only)}>Delete label…</button>}
      {picking && <LabelPicker title="Filter by label" labels={view.labels} on={filter.labels} count={count} toggle={filter.setLabel} close={() => setPicking(false)} />}
      {renaming && only && <RenameDialog label={only} close={() => setRenaming(false)} />}
    </div>
  )
}

function useModal() {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current!.showModal(), [])
  return dialog
}

/** Type to narrow the list; Return ticks the label typed, making it if that's allowed. */
export function LabelPicker({ title, labels, on, count, toggle, close, canAdd }: {
  title: string; labels: string[]; on: string[]; count?: (label: string) => number
  toggle: (label: string, on: boolean) => void; close: () => void; canAdd?: boolean
}) {
  const dialog = useModal()
  const [typed, setTyped] = useState('')
  const query = typed.trim().toLowerCase()
  const matching = labels.filter((l) => l.toLowerCase().includes(query))
  const exact = labels.find((l) => l.toLowerCase() === query)
  const enter = () => {
    const label = exact ?? (canAdd ? typed.trim() : matching.length === 1 ? matching[0] : undefined)
    if (!label) return
    toggle(label, true)
    setTyped('')
  }
  return (
    <dialog className="picker" ref={dialog} onClose={close} aria-label={title}>
      <h3>{title}</h3>
      <form onSubmit={(e) => { e.preventDefault(); enter() }}>
        <input autoFocus aria-label={canAdd ? 'Find or add a label' : 'Find a label'} placeholder={canAdd ? 'Find or add a label' : 'Find a label'} value={typed} onChange={(e) => setTyped(e.target.value)} />
      </form>
      <div className="choices">
        {matching.map((l) => (
          <label className="check" key={l}>
            <input type="checkbox" checked={on.includes(l)} onChange={(e) => toggle(l, e.target.checked)} /> {labelText(l)}
            {count && <span className="count"> {count(l)}</span>}
          </label>
        ))}
        {canAdd && query && !exact && <button className="link" onClick={enter}>Add “{typed.trim()}”</button>}
      </div>
      {canAdd && <p className="quiet">A colon puts a label in a group: AI:Biology</p>}
      <menu><span className="spring" /><button onClick={() => dialog.current!.close()}>Done</button></menu>
    </dialog>
  )
}

function RenameDialog({ label, close }: { label: string; close: () => void }) {
  const dialog = useModal()
  const [name, setName] = useState(label)
  return (
    <dialog className="picker" ref={dialog} onClose={close} aria-label="Rename label">
      <form onSubmit={(e) => { e.preventDefault(); void weekly.renameLabel(label, name); dialog.current!.close() }}>
        <label htmlFor="label-name">New name</label>
        <input id="label-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        <p className="quiet">Labels inside it move with it. The name of an existing label merges the two.</p>
        <menu>
          <span className="spring" />
          <button type="button" onClick={() => dialog.current!.close()}>Cancel</button>
          <button disabled={!name.trim()}>Rename</button>
        </menu>
      </form>
    </dialog>
  )
}
