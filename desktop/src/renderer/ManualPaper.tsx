// "Add manually". Ported from App/Views/ManualPaperSheet.swift.
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { draftProblem, emptyDraft, MANUAL_TYPES, prefilled, type ManualDraft } from '../core/imports'
import type { StagedPdf } from '../main/imports'
import { Icon } from './Icon'
import { aboutPdf, pdfsIn } from './importPdfs'
import { useModal } from './Labels'

const { imports } = window.api

/** pdf: one from the list that couldn't be identified. */
export function ManualPaper({ pdf: listed, close }: { pdf?: StagedPdf; close: () => void }) {
  const dialog = useModal()
  const [draft, setDraft] = useState(emptyDraft)
  const [pdf, setPdf] = useState(listed)
  const [dropping, setDropping] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const chosen = useRef(listed)

  const fill = async (from: StagedPdf) => {
    // A PDF that can't be read can still be added.
    const about = await aboutPdf(from.id).catch(() => undefined)
    if (about && chosen.current === from) setDraft((d) => prefilled(d, about, from.name))
  }
  useEffect(() => { if (listed) void fill(listed) }, [])

  /** The one from the list stays there until it's added. */
  const letGo = () => { if (chosen.current && chosen.current !== listed) void imports.unstage(chosen.current.id) }
  const use = (next?: StagedPdf) => { letGo(); chosen.current = next; setPdf(next) }
  const take = async (staging: Promise<StagedPdf | undefined>) => {
    setError('')
    try {
      const next = await staging
      if (!next) return
      use(next)
      await fill(next)
    } catch (e) { setError(message(e)) }
  }
  const add = async () => {
    setBusy(true)
    setError('')
    try {
      if (!await imports.addManual(draft, pdf?.id)) return
      chosen.current = undefined
      if (listed && pdf !== listed) void imports.dismiss(listed.id)
      dialog.current!.close()
    } catch (e) { setError(`Couldn’t add it: ${message(e)}`) } finally { setBusy(false) }
  }
  const problem = draftProblem(draft)
  const set = (field: keyof ManualDraft) => ({ id: `manual-${field}`, value: draft[field], onChange: (e: { target: { value: string } }) => setDraft({ ...draft, [field]: e.target.value }) })
  const drag = {
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true) } },
    onDragLeave: () => setDropping(false),
    onDrop: (e: DragEvent) => {
      e.preventDefault()
      setDropping(false)
      const [file] = pdfsIn(e.dataTransfer)
      if (file) void take(imports.stageDropped(file))
    },
  }
  return (
    <dialog id="manual" ref={dialog} aria-label="Add a paper manually" onClose={() => { letGo(); close() }} {...drag}>
      <h3>Add a paper manually</h3>
      <p className="quiet">For technical reports, theses and anything else that isn’t in PubMed, bioRxiv, medRxiv or arXiv. Only the title is required.</p>
      <div className={dropping ? 'pdf-box over' : 'pdf-box'}>
        <Icon name="page" />
        <span><strong>{pdf?.name ?? 'Drop a PDF here, or choose one'}</strong>
          <small>{pdf ? 'Saved in your Papers folder when added. Empty fields were filled from it where possible.' : 'Optional. Without one, the paper is added with its link, and the PDF can be added later from the reader.'}</small></span>
        {pdf && <button className="plain" onClick={() => use(undefined)}>Remove</button>}
        <button className="plain" onClick={() => void take(imports.stageChosen())}>{pdf ? 'Change…' : 'Choose PDF…'}</button>
      </div>
      <form id="manual-form" className="fields" onSubmit={(e) => { e.preventDefault(); if (!problem && !busy) void add() }}>
        <label htmlFor="manual-title">Title</label><input autoFocus placeholder="Required" {...set('title')} />
        <label htmlFor="manual-authors">Authors</label><textarea rows={2} placeholder="One a line, or separated by ;" {...set('authors')} />
        <label htmlFor="manual-date">Date</label><input placeholder="2024 or 2024-03-15; today if empty" aria-invalid={problem === 'date'} {...set('date')} />
        <label htmlFor="manual-type">Type</label><select {...set('type')}>{MANUAL_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
        <label htmlFor="manual-source">Source</label><input placeholder="Institution or series, e.g. NASA Technical Report" {...set('source')} />
        <label htmlFor="manual-link">Link</label><input placeholder="Optional web page" aria-invalid={problem === 'link'} {...set('link')} />
        <label htmlFor="manual-doi">DOI</label><input placeholder="Optional" {...set('doi')} />
        <label htmlFor="manual-abstract">Abstract</label><textarea rows={3} placeholder="Optional" {...set('abstract')} />
      </form>
      <menu>
        <span role="status">{error || (problem === 'date' ? 'Write the date as 2024, 2024-03 or 2024-03-15.' : problem === 'link' ? 'The link isn’t a web address.' : '')}</span>
        <button onClick={() => dialog.current!.close()}>Cancel</button>
        <button className="main" form="manual-form" disabled={problem !== undefined || busy}>{busy ? 'Adding…' : pdf ? 'Add and Save PDF' : 'Add to Collections'}</button>
      </menu>
    </dialog>
  )
}

/** Without what Electron puts before it. */
const message = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '')
