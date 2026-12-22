// A paper in the lists. Ported from PaperRow in App/Views/PaperListView.swift.
import { useState } from 'react'
import { JOURNALS, type JournalID } from '../core/journals'
import { FORMATS, type CitationFormat } from '../core/citations'
import type { ContentType } from '../core/papers'
import { personName } from '../core/people'
import type { Row } from '../core/weekly'
import type { View } from '../main/weekly'
import { SupplementLink, useFileDrop } from './Files'
import { Icon, type IconName } from './Icon'
import { LabelPicker } from './Labels'

const { weekly } = window.api

/** The added journals take the colour of their publisher's flagship. */
export const accent = (id: JournalID) => {
  if (['nature', 'science', 'cell', 'pubmed', 'biorxiv', 'medrxiv', 'arxiv', 'manual'].includes(id)) return id
  return { nature: 'nature', science: 'science', cellPress: 'cell', other: 'other' }[JOURNALS[id].site]
}

export const TYPE_LOOK: Record<ContentType, { icon: IconName; color: string }> = {
  research: { icon: 'flask', color: 'blue' }, review: { icon: 'books', color: 'purple' }, news: { icon: 'weekly', color: 'red' }, other: { icon: 'bubble', color: 'gray' },
}

const SHOW_FILE = navigator.platform.startsWith('Mac') ? 'Open in Finder' : 'Show in Folder'

export function SectionHeader({ title, count, icon, color, children }: { title: string; count: number; icon: IconName; color: string; children?: React.ReactNode }) {
  return <h2 data-color={color}><Icon name={icon} />{title} <span className="pill">{count}</span>{children}</h2>
}

/** Instead of a list with nothing in it. */
export function Empty({ icon, title, children }: { icon: IconName; title: string; children?: React.ReactNode }) {
  return <div className="empty"><Icon name={icon} /><strong>{title}</strong>{children && <p>{children}</p>}</div>
}

/** The user's labels, and a button to change them. */
export function RowLabels({ row, labels }: { row: Row; labels: string[] }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      {row.labels.map((l) => <span className="tag label" key={l}>{l}</span>)}
      <button className="tag add-label" aria-expanded={open} title="Add or remove labels: type to find one, or type a new one and press Return" onClick={() => setOpen(true)}>+ Label</button>
      {open && <LabelPicker title={`Labels of ${row.title}`} labels={labels} on={row.labels} close={() => setOpen(false)} canAdd toggle={(label, on) => void weekly.setLabel(row.id, label, on)} />}
    </>
  )
}

export function PaperRow({ row, view, own }: { row: Row; view: View; own: boolean }) {
  const [expanded, setExpanded] = useState(false)
  // A drag that selects text isn't a click.
  const click = (action: () => void) => () => { if (!getSelection()?.toString()) action() }
  const expand = click(() => setExpanded(!expanded))
  const drop = useFileDrop(row.id)
  const setAside = row.dismissed || (row.skipped && !row.later)
  return (
    <article data-id={row.id} data-over={drop.over || undefined} {...drop.on} onContextMenu={(e) => { e.preventDefault(); void weekly.menu(row.id) }}>
      <div className="paper">
        <div className="tags">
          <span className="journal" data-accent={accent(row.journal)}>{row.journalName}</span>
          {row.type !== 'research' && <span className="tag"><Icon name={TYPE_LOOK[row.type].icon} />{row.typeLabel}</span>}
          {own ? <>
            {row.daysLeft !== undefined && <span className="tag removed">{row.daysLeft <= 1 ? 'Removed · goes tomorrow' : `Removed · goes in ${row.daysLeft} days`}</span>}
            <RowLabels row={row} labels={view.labels} />
          </> : <>
            {row.openAccess && <span className="tag">Open access</span>}
            {row.journal === 'pubmed' && <span className="tag">PubMed</span>}
            {view.settings.topics.filter((t) => row.topics.includes(t.id)).map((t) => <span className="tag" key={t.id}><Icon name="number" />{t.name}</span>)}
            {view.settings.people.filter((p) => row.people.includes(p.id)).map((p) => <span className="tag" key={p.id}><Icon name="person" />{personName(p)}</span>)}
          </>}
          <time>{row.date}</time>
        </div>
        <h3>
          <button className="title" onClick={click(() => void weekly.open(row.id))} title={row.saved ? 'Open the saved PDF' : 'Get the PDF and read it'}>{row.title}</button>
          {own && row.saved && <button className="show-file quiet-action" aria-label={SHOW_FILE} title={SHOW_FILE} onClick={() => weekly.showFile(row.id)}><Icon name="folder" /></button>}
          <CopyCitation id={row.id} style={view.settings.defaultCitationStyle} />
        </h3>
        {own && row.mine && <p className={expanded ? 'mine' : 'mine folded'} onClick={expand}>{row.mine}</p>}
        {row.summary && <p className={expanded ? 'summary' : 'summary folded'} title={expanded ? 'Show less' : 'Show the full description'} onClick={expand}>{row.summary}</p>}
        {row.authors.length > 0 && <div className="authors" title={expanded ? 'Show less' : 'Show every author'} onClick={expand}><Icon name="people" /><span className={expanded ? undefined : 'folded'}>{row.authors.join(', ')}</span></div>}
        <SupplementLink id={row.id} supplements={row.supplements} saved={row.saved} />
      </div>
      {drop.over && <span className="drop-hint"><Icon name="clip" />{row.saved ? 'Add as supplementary files' : 'Add the PDF or supplementary files'}</span>}
      {drop.sheet}
      <div className="actions">
        {own ? <>
          <button className="doi quiet-action" title="Open the paper online" onClick={() => weekly.openDoi(row.id)}><span>DOI</span></button>
          <button className="quiet-action" data-color="red" aria-label="Reading list" aria-pressed={row.reading !== undefined} title={row.reading ? 'On your reading list. Click to take it off.' : 'Add to My reading list'} onClick={() => weekly.toggleListed(row.id)}><Icon name={row.reading ? 'onList' : 'addToList'} /></button>
          <button className="quiet-action" aria-label={row.daysLeft === undefined ? 'Remove' : 'Bring back'} title={row.daysLeft === undefined ? 'Remove: dims it at the bottom; after a week it leaves Collections' : 'Keep it in Collections'} onClick={() => weekly.toggleRemoving(row.id)}><Icon name={row.daysLeft === undefined ? 'dismiss' : 'bringBack'} /></button>
        </> : <>
          <button className="quiet-action" data-color="amber" aria-label="Collect" aria-pressed={row.collected} title={row.collected ? 'In Collections. Click to remove.' : 'Add to Collections'} onClick={() => weekly.toggleCollected(row.id)}><Icon name={row.collected ? 'bookmarked' : 'bookmark'} /></button>
          <button className="quiet-action" data-color="later" aria-label="Come back later" aria-pressed={row.later} title={row.later ? 'Remove from Come back later' : 'Come back later: keep this paper at the top of the list, even after the issue changes'} onClick={() => weekly.toggleLater(row.id)}><Icon name={row.later ? 'questioned' : 'question'} /></button>
          {setAside
            ? <button className="quiet-action" aria-label="Bring back" title="Bring back" onClick={() => row.dismissed ? weekly.toggleDismissed(row.id) : weekly.restore(row.id)}><Icon name="bringBack" /></button>
            : <button className="quiet-action" aria-label="Dismiss" title="Dismiss: dim this paper and move it to the bottom" onClick={() => weekly.toggleDismissed(row.id)}><Icon name="dismiss" /></button>}
        </>}
        <Status saved={row.saved} />
        <button className="quiet-action" aria-label="Email" title="Email: new draft with the DOI link" onClick={() => weekly.email(row.id)}><Icon name="envelope" /></button>
      </div>
    </article>
  )
}

/** Copies the paper's citation in the style chosen in the Citations menu. */
function CopyCitation({ id, style }: { id: string; style: CitationFormat }) {
  const [state, setState] = useState<'busy' | 'copied'>()
  const copy = async () => {
    setState('busy')
    try {
      await weekly.copyCitations([id], style)
      setState('copied')
      setTimeout(() => setState(undefined), 1500)
    } catch (e) {
      setState(undefined)
      throw e
    }
  }
  return (
    <button className={state ? `cite ${state}` : 'cite quiet-action'} aria-label={state === 'copied' ? 'Copied' : 'Copy the citation'} disabled={state === 'busy'} title={`Copy the citation (${FORMATS[style].short}; change it in the Citations menu)`} onClick={() => void copy()}>
      <Icon name={state === 'copied' ? 'check' : 'quotes'} />
    </button>
  )
}

/** Keeps its place when there's nothing to say, so the buttons line up. */
export const Status = ({ saved }: { saved: boolean }) => <span className="status" role="img" aria-label={saved ? 'Saved' : 'Not saved'} title={saved ? 'In your Papers folder' : undefined}>{saved && <Icon name="ticked" />}</span>
