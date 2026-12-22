// Ported from App/Views/ImportsView.swift.
import { useEffect, useState, type DragEvent, type ReactNode } from 'react'
import { PREPRINT_LIMIT, PUBMED_LIMIT } from '../core/importLimits'
import type { ImportFields } from '../core/imports'
import type { ImportRow, ImportsView, PdfRow } from '../main/imports'
import { Icon, type IconName } from './Icon'
import { importPdfs, pdfsIn } from './importPdfs'
import { ManualPaper } from './ManualPaper'
import { useRemembered } from './remembered'
import { accent, Empty, SectionHeader } from './Row'

const { imports, weekly } = window.api

export function useImports(): ImportsView | undefined {
  const [view, setView] = useState<ImportsView>()
  useEffect(() => {
    const stop = imports.onView(setView)
    void imports.view().then(setView)
    return stop
  }, [])
  return view
}

const FIELDS: { id: keyof ImportFields; label: string; hint: string }[] = [
  { id: 'title', label: 'Title', hint: 'Words in the title' },
  { id: 'author', label: 'Author', hint: 'Jared Rutter or Rutter J' },
  { id: 'journal', label: 'Journal', hint: 'Mol Cell or Molecular Cell' },
  { id: 'doi', label: 'DOI', hint: '10.1016/j.cell.2026.08.023, a doi.org link, or an arXiv id' },
  { id: 'pmid', label: 'PMID', hint: 'One or more, e.g. 39812345, 40123456' },
]
const BLANK: ImportFields = { title: '', author: '', journal: '', doi: '', pmid: '' }

export function ImportsPage({ view }: { view: ImportsView }) {
  const [typed, setTyped] = useRemembered<string>('importFields', '{}')
  const fields: ImportFields = { ...BLANK, ...JSON.parse(typed) }
  /** The box for adding by hand is open, perhaps for a PDF that wasn't identified. */
  const [manual, setManual] = useState<{ pdf?: PdfRow }>()
  const [dropping, setDropping] = useState(false)
  const canSearch = Object.values(fields).some((f) => f.trim())
  const { results: { pubmed, preprints, arxiv }, pdfs, searching, searched, error } = view
  const found = pubmed.length + preprints.length + arxiv.length > 0
  const collected = pubmed.filter((r) => r.copy).length

  const drag = {
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true) } },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false) },
    onDrop: (e: DragEvent) => {
      e.preventDefault()
      setDropping(false)
      const files = pdfsIn(e.dataTransfer)
      if (files.length) void importPdfs(imports.dropPdfs(files))
    },
  }
  return (
    <>
      <div id="imports" {...drag}>
        <form onSubmit={(e) => { e.preventDefault(); if (canSearch && !searching) void imports.search(fields) }}>
          <div className="fields">
            {FIELDS.map(({ id, label, hint }) => (
              <label key={id}><span>{label}</span><input name={id} placeholder={hint} value={fields[id]} onChange={(e) => setTyped(JSON.stringify({ ...fields, [id]: e.target.value }))} /></label>
            ))}
          </div>
          <div className="line">
            <button className="main" disabled={!canSearch || searching}>Search</button>
            <button type="button" className="plain" disabled={!canSearch && !searched} onClick={() => { setTyped('{}'); void imports.clearSearch() }}>Clear</button>
            <span className="rule" />
            <button type="button" className="plain" title="Pick PDFs you already have, or drop them on this page. Each is matched to PubMed, bioRxiv, medRxiv or arXiv." onClick={() => void importPdfs(imports.choosePdfs())}>Import PDFs…</button>
            <button type="button" className="plain" title="Add a technical report, a thesis or anything else by typing its details, with its PDF if you have it" onClick={() => setManual({})}>Add Manually…</button>
            <small>All fields have to match. Several DOIs match any of them. PMIDs are looked up on their own.</small>
          </div>
        </form>
        <main id="list" tabIndex={-1}>
          {error && <p className="notice" role="status">{error}</p>}
          {pdfs.length > 0 && <Pdfs pdfs={pdfs} addManually={(pdf) => setManual({ pdf })} />}
          {searching && <p className="notice mild" role="status">Searching PubMed, bioRxiv, medRxiv and arXiv…</p>}
          <Results title="PubMed" limit={PUBMED_LIMIT} rows={pubmed} icon="books">
            {collected > 0 && <p className="footnote">{collected} already in Collections (matched by PMID or DOI).</p>}
          </Results>
          <Results title="bioRxiv and medRxiv preprints" limit={PREPRINT_LIMIT} rows={preprints} icon="page" />
          <Results title="arXiv preprints" limit={PREPRINT_LIMIT} rows={arxiv} icon="plainPage" />
          {!found && !searching && !error && (searched
            ? <Empty icon="find" title="No papers found">Nothing on PubMed, bioRxiv, medRxiv or arXiv. Try fewer title words, or check the author’s spelling.</Empty>
            : !pdfs.length && <Empty icon="imports" title="Find a paper">Fill in any of the fields above and press Return, or drop PDFs you already have on this page. arXiv ids such as 2401.12345 work in the DOI field.</Empty>)}
        </main>
        {dropping && <div className="drop-here"><Icon name="imports" />Drop PDFs to import them</div>}
      </div>
      {manual && <ManualPaper pdf={manual.pdf} close={() => setManual(undefined)} />}
    </>
  )
}

function Results({ title, limit, rows, icon, children }: { title: string; limit: number; rows: ImportRow[]; icon: IconName; children?: ReactNode }) {
  if (!rows.length) return null
  return (
    <section aria-label={title}>
      <SectionHeader title={rows.length >= limit ? `${title} (first ${limit})` : title} count={rows.length} icon={icon} color="indigo" />
      {rows.map((r) => <Found key={r.id} row={r} />)}
      {children}
    </section>
  )
}

function Pdfs({ pdfs, addManually }: { pdfs: PdfRow[]; addManually: (pdf: PdfRow) => void }) {
  const [busy, setBusy] = useState(false)
  const addable = pdfs.filter((p) => p.paper && !p.paper.copy?.saved).length
  return (
    <section aria-label="From your PDFs">
      <SectionHeader title="From your PDFs" count={pdfs.length} icon="page" color="indigo">
        <span className="spring" />
        <button className="link" disabled={busy || !addable} title="Add every identified paper to Collections, with its PDF" onClick={() => { setBusy(true); void imports.addAll().finally(() => setBusy(false)) }}>Add all ({addable})</button>
        <button className="link" onClick={() => imports.clearPdfs()}>Clear</button>
      </SectionHeader>
      {pdfs.map((pdf) => pdf.paper ? <Found key={pdf.id} row={pdf.paper} pdf={pdf} /> : (
        <article key={pdf.id} className="pdf">
          <div className="paper">
            <strong>{pdf.name}</strong>
            <p className="summary">{pdf.reason ? `Not imported: ${pdf.reason}` : 'Reading…'}</p>
          </div>
          {pdf.reason && <div className="actions wide">
            {pdf.kept && <button className="plain" title="Type this paper’s details yourself, and add it with this PDF" onClick={() => addManually(pdf)}>Add Manually…</button>}
            <Dismiss pdf={pdf} />
          </div>}
        </article>
      ))}
    </section>
  )
}

const Dismiss = ({ pdf }: { pdf: PdfRow }) => <button className="icon-only" aria-label="Remove from the list" title="Remove from the list" onClick={() => imports.dismiss(pdf.id)}><Icon name="dismiss" /></button>

function Found({ row, pdf }: { row: ImportRow; pdf?: PdfRow }) {
  const [busy, setBusy] = useState(false)
  /** Added from here just now. */
  const [added, setAdded] = useState(false)
  const add = async () => {
    setBusy(true)
    try { if (pdf ? await imports.add(pdf.id) : (await weekly.toggleCollected(row.id), true)) setAdded(true) } finally { setBusy(false) }
  }
  const attach = pdf && row.copy && !row.copy.saved
  return (
    <article onContextMenu={(e) => { e.preventDefault(); void imports.menu(row.id) }}>
      <div className="paper">
        <div className="tags">
          <span className="journal" data-accent={accent(row.journal)}>{row.journalName}</span>
          {row.pmid && <span className="tag">PMID {row.pmid}</span>}
          {['biorxiv', 'medrxiv', 'arxiv'].includes(row.journal) && <span className="tag">Preprint</span>}
          {row.openAccess && <span className="tag">Open access</span>}
          <time>{row.date}</time>
        </div>
        <h3><button className="title" title="Open the paper" onClick={() => { if (!getSelection()?.toString()) void weekly.open(row.id) }}>{row.title}</button></h3>
        {row.authors.length > 0 && <div className="authors"><Icon name="people" /><span className="folded" title={row.authors.slice(0, 50).join(', ')}>{row.authors.join(', ')}</span></div>}
        {pdf && <small className="from">From {pdf.name}</small>}
      </div>
      <div className="actions wide">
        {row.copy && !attach
          ? <span className={added ? 'have added' : 'have'}><Icon name={added ? 'ticked' : 'bookmarked'} />{added ? 'Added' : 'Already in Collections'}{row.copy.title && !added && <small>as “{row.copy.title}”</small>}</span>
          : <button className="plain" disabled={busy} title={attach ? 'It’s in Collections without a PDF. Saves this one to it.' : pdf ? 'Add to Collections and save this PDF' : undefined} onClick={() => void add()}>{busy ? 'Adding…' : attach ? 'Attach PDF' : 'Add to Collections'}</button>}
        {pdf && <Dismiss pdf={pdf} />}
      </div>
    </article>
  )
}
