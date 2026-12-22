import { useEffect, useRef, useState } from 'react'
import { isInside, labelParts } from '../core/collection'
import type { Row } from '../core/weekly'
import type { View } from '../main/weekly'
import { Icon } from './Icon'
import { useRemembered } from './remembered'

const { weekly, menu } = window.api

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

/** shown: the papers in the list now. */
export function LabelBar({ filter, view, shown }: { filter: ReturnType<typeof usePaperFilter>; view: View; shown: Row[] }) {
  const [picking, setPicking] = useState(false)
  const [renaming, setRenaming] = useState<string>()
  const papers = filter.savedOnly ? view.collection.filter((r) => r.saved) : view.collection
  const count = (label: string) => papers.filter((r) => r.labels.some((l) => isInside(l, label))).length
  const unlabelled = papers.filter((r) => !r.labels.length).length
  const isGroup = (label: string) => view.labels.some((l) => l !== label && isInside(l, label))
  const change = async (label: string) => {
    const chosen = await menu(['Rename or Move…', isGroup(label) ? 'Delete Group…' : 'Delete Label…', 'Export as ZIP…'])
    if (chosen === 0) { setPicking(false); setRenaming(label) }
    if (chosen === 1) void weekly.deleteLabel(label)
    if (chosen === 2) void weekly.exportLabel(label)
  }
  const name = filter.labels.map((l) => labelParts(l).join(' - ')).join(filter.matchAll ? ' + ' : ' or ') || (filter.noLabel ? 'No label' : filter.savedOnly ? 'Saved papers' : 'Collections')
  return (
    <div className="bar" role="group" aria-label="Labels">
      <button className="chip" data-color="green" aria-pressed={filter.savedOnly} title="Show only papers with a PDF in your Papers folder" onClick={filter.toggleSaved}><Icon name="ticked" />Saved <span>{view.collection.filter((r) => r.saved).length}</span></button>
      <span className="rule" />
      {filter.noLabel && <button className="chip" data-color="orange" aria-pressed title="Stop filtering" onClick={filter.toggleNoLabel}><Icon name="tag" />No label <span>{unlabelled}</span><Icon name="close" /></button>}
      {filter.labels.map((l) => (
        <button key={l} className="chip" data-color="green" aria-pressed title="Remove this filter. Right-click to rename or delete the label." onClick={() => filter.setLabel(l, false)} onContextMenu={(e) => { e.preventDefault(); void change(l) }}>
          <Icon name={isGroup(l) ? 'folder' : 'tag'} />{l} <span>{count(l)}</span><Icon name="close" />
        </button>
      ))}
      {filter.labels.length > 1 && (
        <div className="segments" role="radiogroup" aria-label="Papers must have" title="Any: papers with at least one of the chosen labels. All: only papers with every chosen label.">
          <button role="radio" aria-checked={!filter.matchAll} onClick={() => filter.setMatchAll(false)}>Any</button>
          <button role="radio" aria-checked={filter.matchAll} onClick={() => filter.setMatchAll(true)}>All</button>
        </div>
      )}
      <button className="chip dashed" id="filter-labels" aria-expanded={picking} title="Filter by a label, or show papers with no label" onClick={() => setPicking(true)}><Icon name="plus" />Filter</button>
      {(filter.savedOnly || filter.noLabel || filter.labels.length > 0) && <button className="link" onClick={filter.clear}>Clear</button>}
      <span className="spring" />
      <button className="link" id="export-zip" aria-busy={view.exporting} disabled={view.exporting} title="Save the PDFs of the papers shown, of a label or of everything as a ZIP file" onClick={() => weekly.exportMenu(shown.map((r) => r.id), name)}><Icon name="share" />{view.exporting ? 'Exporting…' : 'Export ZIP'}</button>
      {picking && <LabelPicker title="Filter by label" labels={view.labels} on={filter.labels} count={count} toggle={filter.setLabel} close={() => setPicking(false)} change={change}
        noLabel={{ on: filter.noLabel, count: unlabelled, toggle: filter.toggleNoLabel }} />}
      {renaming && <RenameDialog label={renaming} close={() => setRenaming(undefined)} />}
    </div>
  )
}

export function useModal() {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current!.showModal(), [])
  return dialog
}

/** Under the button that opened it. Type to narrow the list; Return ticks the label typed, making it if that's allowed. */
export function LabelPicker({ title, labels, on, count, toggle, close, canAdd, noLabel, change }: {
  title: string; labels: string[]; on: string[]; count?: (label: string) => number
  toggle: (label: string, on: boolean) => void; close: () => void; canAdd?: boolean
  noLabel?: { on: boolean; count: number; toggle: () => void }; change?: (label: string) => void
}) {
  const dialog = useModal()
  const [typed, setTyped] = useState('')
  /** Open groups, one per line. */
  const [opened, setOpened] = useRemembered<string>('labelFilterExpanded', '')
  const open = opened.split('\n').filter((l) => labels.includes(l))
  const query = typed.trim().toLowerCase()
  const exact = labels.find((l) => l.toLowerCase() === query)
  // To filter: a tree, where closed groups hide what's inside. Searching shows full names.
  const tree = !canAdd && !query
  const parents = (l: string) => l.split(':').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join(':'))
  const matching = labels.filter((l) => tree ? parents(l).every((p) => !labels.includes(p) || open.includes(p)) : l.toLowerCase().includes(query))
  const isGroup = (label: string) => labels.some((l) => l !== label && isInside(l, label))
  const enter = () => {
    const label = exact ?? (canAdd ? typed.trim() : matching.length === 1 ? matching[0] : undefined)
    if (!label) return
    toggle(label, true)
    setTyped('')
  }
  return (
    <dialog className="picker popover" ref={dialog} onClose={close} aria-label={title} onClick={(e) => { if (e.target === dialog.current) dialog.current.close() }}>
      <form onSubmit={(e) => { e.preventDefault(); enter() }}>
        <Icon name={canAdd ? 'tag' : 'filter'} />
        <input autoFocus aria-label={canAdd ? 'Type a label' : 'Find a label'} placeholder={canAdd ? 'Type a label…' : 'Find a label…'} value={typed} onChange={(e) => setTyped(e.target.value)} />
      </form>
      <div className="choices">
        {canAdd && query && !exact && <button className="add" onClick={enter}><Icon name="plus" />Add “{typed.trim()}”</button>}
        {noLabel && 'no label'.includes(query) && <label className="no-label"><input type="checkbox" className="round" checked={noLabel.on} onChange={noLabel.toggle} />
          {tree && <span className="no-disclosure" />}<span className="name">No label</span><span className="count">{noLabel.count}</span></label>}
        {matching.map((l) => (
          <label key={l} style={tree ? { paddingLeft: 8 + 14 * parents(l).filter((p) => labels.includes(p)).length } : undefined} onContextMenu={change && ((e) => { e.preventDefault(); change(l) })}>
            <input type="checkbox" className="round" checked={on.includes(l)} onChange={(e) => toggle(l, e.target.checked)} />
            {tree && (isGroup(l)
              ? <button className="disclosure" aria-label={`Labels in ${l}`} aria-expanded={open.includes(l)} onClick={() => setOpened((open.includes(l) ? open.filter((o) => o !== l) : [...open, l]).join('\n'))}><Icon name="chevron" /></button>
              : <span className="no-disclosure" />)}
            {!canAdd && <Icon name={isGroup(l) ? 'folder' : 'tag'} />}
            <span className="name">{tree && parents(l).some((p) => labels.includes(p)) ? l.split(':').at(-1) : l}</span>
            {count && <span className="count">{count(l)}</span>}
          </label>
        ))}
        {!labels.length && !query && <p className="quiet">{canAdd ? 'No labels yet. Type one and press Return. Use : for groups, like AI:Biology.' : 'No labels yet. Use + Label on a paper to add one.'}</p>}
      </div>
      <menu>
        <small>{!canAdd ? 'Groups show everything inside them' : exact ? `Return ticks “${exact}”` : query ? `Return adds “${typed.trim()}”` : 'Click to tick. Type Group:Label to group.'}</small>
        <button onClick={() => dialog.current!.close()}>Done</button>
      </menu>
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
