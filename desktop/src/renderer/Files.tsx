// A paper's supplementary files, files dropped on it, and Manage Files. Ported from App/Supplementary.swift, PaperDrop.swift and ManageFiles.swift.
import { useEffect, useState, type DragEvent, type ReactNode } from 'react'
import { isPdfName, opensHere, type SupplementFile } from '../core/supplements'
import type { DropView } from '../main/drops'
import type { View } from '../main/weekly'
import { aboutBytes } from './importPdfs'
import { Icon } from './Icon'
import { useModal } from './Labels'

const { files } = window.api
const SHOW = navigator.platform.startsWith('Mac') ? 'Show in Finder' : 'Show in Folder'
const TRASH = navigator.platform.startsWith('Win') ? 'Recycle Bin' : 'Trash'

export function sizeText(bytes?: number): string {
  if (bytes === undefined) return ''
  let size = bytes, unit = 0
  for (; size >= 1000 && unit < 3; unit++) size /= 1000
  return `${unit && size < 100 ? size.toFixed(1) : Math.round(size)} ${['bytes', 'KB', 'MB', 'GB'][unit]}`
}
const kindOf = (f: SupplementFile) => f.folder ? 'Folder' : [/\.([^.]+)$/.exec(f.name)?.[1].toUpperCase(), sizeText(f.size)].filter(Boolean).join(' · ')
const FileIcon = ({ file }: { file: SupplementFile }) => <Icon name={file.folder ? 'folder' : isPdfName(file.name) ? 'page' : 'plainPage'} />

/** Opens the only file, or asks which. Right-click to add more. */
export function SupplementButton({ id, supplements, className, children }: { id: string; supplements: SupplementFile[]; className?: string; children: ReactNode }) {
  const [choosing, setChoosing] = useState(false)
  const [only] = supplements
  const title = !only ? 'No supplementary files yet. Click to add some.'
    : supplements.length > 1 ? `Supplementary files (${supplements.length}): choose one to open` : `Open ${opensHere(only) ? 'the supplementary PDF' : 'the supplementary file'} (${only.name})`
  return (
    <>
      <button className={`supplement ${className ?? ''}`} aria-label="Supplementary files" title={title} aria-expanded={supplements.length > 1 ? choosing : undefined}
        onClick={() => { if (!only) void files.add(id); else if (supplements.length > 1) setChoosing(true); else void files.open(id, only.name) }}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); void files.menu(id) }}>{children}</button>
      {choosing && <Chooser id={id} supplements={supplements} close={() => setChoosing(false)} />}
    </>
  )
}

function Chooser({ id, supplements, close }: { id: string; supplements: SupplementFile[]; close: () => void }) {
  const dialog = useModal()
  const then = (action: Promise<void>) => { void action; dialog.current!.close() }
  return (
    <dialog className="picker popover" ref={dialog} onClose={close} aria-label="Which supplementary file?" onClick={(e) => { if (e.target === dialog.current) dialog.current.close() }}>
      <div className="choices">
        {supplements.map((f) => <button className="file" key={f.name} onClick={() => then(files.open(id, f.name))}><FileIcon file={f} /><span className="name">{f.name}<small>{kindOf(f)}</small></span></button>)}
      </div>
      <menu><button onClick={() => then(files.add(id))}>Add Files…</button><span className="spring" /><button onClick={() => then(files.showAll(id))}>{SHOW}</button></menu>
    </dialog>
  )
}

/** Under the authors. */
export function SupplementLink({ id, supplements, saved }: { id: string; supplements: SupplementFile[]; saved: boolean }) {
  const [only] = supplements
  if (!only) return null
  return (
    <div className="supplements">
      <SupplementButton id={id} supplements={supplements} className="link"><Icon name="clip" />
        {supplements.length > 1 ? `Supplementary · ${supplements.length} files` : opensHere(only) ? 'Supplementary PDF' : `Supplementary · ${only.name}`}</SupplementButton>
      {!saved && <span className="quiet" title="Only supplementary files are saved for this paper. Drop its PDF here to add the main text.">No main PDF saved</span>}
    </div>
  )
}

// MARK: Dropping files on a row

/** over: files are being dragged over it. sheet: asks what they are, when that isn't clear. */
export function useFileDrop(id: string) {
  const [over, setOver] = useState(false)
  const [sheet, setSheet] = useState<{ drop: DropView; main?: number }>()
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files')
  const take = async (dropped: File[]) => {
    const drop = await files.drop(id, dropped)
    if (!drop) return
    let main: number | undefined
    if (!drop.hasMain) for (const [i, file] of drop.files.entries()) {
      if (!opensHere(file)) continue
      // Unreadable or scanned: can't tell.
      const looks = await files.readDropped(drop.id, i).then(aboutBytes).then((about) => files.looksLikeMain(drop.id, about)).catch(() => undefined)
      if (drop.files.length === 1 && looks !== false) { if (!await files.saveDropped(drop.id, 0, [])) void files.cancelDrop(drop.id); return }
      if (looks) { main = i; break }
    }
    setSheet({ drop, main })
  }
  return {
    over,
    on: {
      onDragOver: (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setOver(true) } },
      onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) },
      onDrop: (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); setOver(false); void take([...e.dataTransfer.files]) } },
    },
    sheet: sheet && <DroppedFiles drop={sheet.drop} suggested={sheet.main} close={() => setSheet(undefined)} />,
  }
}

function DroppedFiles({ drop, suggested, close }: { drop: DropView; suggested?: number; close: () => void }) {
  const dialog = useModal()
  const [main, setMain] = useState(suggested)
  const [left, setLeft] = useState<number[]>([])
  const kept = drop.files.map((_, i) => i).filter((i) => !left.includes(i))
  const others = kept.filter((i) => i !== main)
  const one = drop.files.length === 1
  const keep = (i: number, on: boolean) => { setLeft(on ? left.filter((l) => l !== i) : [...left, i]); if (!on && main === i) setMain(undefined) }
  const save = async () => { if (await files.saveDropped(drop.id, main, others)) dialog.current!.close() }
  return (
    <dialog className="files-sheet" ref={dialog} aria-label="Dropped files" onClose={(e) => { if (e.target === dialog.current) { void files.cancelDrop(drop.id); close() } }}>
      <h3><Icon name="save" />{one ? 'Dropped file' : `Dropped files (${drop.files.length})`}</h3>
      <h4>{drop.title}</h4>
      {one && !drop.hasMain && <p>{opensHere(drop.files[0]) ? 'This PDF doesn’t seem to be the main text of this paper: its title and DOI aren’t on the first pages.' : 'This paper has no main PDF saved yet.'}</p>}
      {drop.hasMain && <p className="quiet">The main PDF is already saved, so these are added as supplementary files.</p>}
      <ul>
        {drop.files.map((f, i) => (
          <li key={i} data-left={left.includes(i) || undefined}>
            <input type="checkbox" aria-label={`Keep ${f.name}`} checked={!left.includes(i)} onChange={(e) => keep(i, e.target.checked)} />
            <FileIcon file={f} />
            <span className="name">{f.name}<small>{main === i ? 'Main text' : left.includes(i) ? 'Left out' : 'Supplementary'}{i === suggested && ' · looks like the main text'}</small></span>
            {opensHere(f) && !drop.hasMain && <button aria-pressed={main === i} onClick={() => { setMain(main === i ? undefined : i); keep(i, true) }}>{main === i ? 'Main Text' : 'Make Main Text'}</button>}
          </li>
        ))}
      </ul>
      {!drop.hasMain && main === undefined && kept.length > 0 && <p className="warn">No main text chosen. This paper has no PDF saved, so these files are kept as supplementary files only. You can add the main PDF later by dropping it on the paper.</p>}
      <menu><span className="spring" /><button onClick={() => dialog.current!.close()}>Cancel</button>
        <button className="main" disabled={!kept.length} onClick={() => void save()}>{main !== undefined ? (others.length ? 'Save' : 'Save as Main Text') : drop.hasMain ? 'Add as Supplementary' : 'Save as Supplementary Only'}</button></menu>
    </dialog>
  )
}

// MARK: Manage Files

/** Opened from a paper's menu. */
export function ManageFiles({ view }: { view: View }) {
  const [id, setId] = useState<string>()
  useEffect(() => files.onManage(setId), [])
  const row = id && [...view.collection, ...view.rows, ...view.people].find((r) => r.id === id)
  return row ? <Manager key={row.id} id={row.id} title={row.title} saved={row.saved} supplements={row.supplements} close={() => setId(undefined)} /> : null
}

function Manager({ id, title, saved, supplements, close }: { id: string; title: string; saved: boolean; supplements: SupplementFile[]; close: () => void }) {
  const dialog = useModal()
  const [main, setMain] = useState<{ name: string; size?: number }>()
  useEffect(() => { void files.main(id).then(setMain) }, [id, saved, supplements])
  const line = (file: SupplementFile, isMain: boolean) => {
    const name = isMain ? undefined : file.name
    return (
      <li key={`${isMain} ${file.name}`}>
        <FileIcon file={file} />
        <span className="name">{file.name}<small>{kindOf(file)}</small></span>
        <select aria-label={`What ${file.name} is`} title={opensHere(file) ? 'What this file is to the paper' : 'Only a PDF can be the main text'} value={isMain ? 'main' : 'supplementary'} onChange={() => void files.setMain(id, name)}>
          <option value="main" disabled={!opensHere(file)}>Main text</option>
          <option value="supplementary">Supplementary</option>
        </select>
        <button className="plain" aria-label={`${SHOW}: ${file.name}`} title={SHOW} onClick={() => void files.show(id, name)}><Icon name="find" /></button>
        <button className="plain" aria-label={`Move ${file.name} to the ${TRASH}`} title={`Move to ${TRASH}`} onClick={() => void files.remove(id, name)}><Icon name="dismiss" /></button>
      </li>
    )
  }
  return (
    <dialog className="files-sheet" ref={dialog} aria-label="Manage files" onClose={(e) => { if (e.target === dialog.current) close() }}>
      <h3>Manage Files</h3>
      <h4>{title}</h4>
      {saved || supplements.length ? <ul>{saved && main && line({ ...main, folder: false }, true)}{supplements.map((f) => line(f, false))}</ul> : <p className="quiet">No saved files.</p>}
      <menu><button onClick={() => void files.add(id)}>Add Files…</button><span className="spring" /><button className="main" onClick={() => dialog.current!.close()}>Done</button></menu>
    </dialog>
  )
}
