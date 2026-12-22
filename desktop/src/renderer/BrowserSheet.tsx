// A paper sent from the browser. Ported from BrowserAddSheet in App/BrowserAdd.swift.
import { useEffect, useState } from 'react'
import type { BrowserAddView } from '../main/browserAdd'
import type { View } from '../main/weekly'
import { Icon } from './Icon'
import { useModal } from './Labels'
import { RowLabels } from './Row'

const { browser, weekly } = window.api

export function BrowserSheet({ view }: { view: View }) {
  const [sent, setSent] = useState<BrowserAddView>()
  useEffect(() => {
    const stop = browser.onView(setSent)
    void browser.view().then(setSent)
    return stop
  }, [])
  return sent && <Sheet key={sent.id} sent={sent} view={view} />
}

function Sheet({ sent, view }: { sent: BrowserAddView; view: View }) {
  const dialog = useModal()
  const close = () => dialog.current!.close()
  const row = 'paper' in sent ? view.collection.find((r) => r.id === sent.paper) : undefined
  return (
    <dialog id="from-browser" ref={dialog} aria-label="From your browser" onClose={(e) => { if (e.target === dialog.current) void browser.close(sent.id) }}>
      <h3><Icon name="browser" />From your browser</h3>
      {'lookingUp' in sent ? <>
        <p className="quiet" role="status">Looking up {sent.lookingUp}…</p>
        <menu><span className="spring" /><button onClick={close}>Cancel</button></menu>
      </> : 'problem' in sent ? <>
        <p role="status">{sent.problem}</p>
        {sent.title && <p className="quiet">{sent.title}</p>}
        <menu><span className="spring" />
          {sent.canAddPage && <button onClick={() => void browser.addPage()}>Add the Page as a Link</button>}
          <button className="main" onClick={close}>Close</button></menu>
      </> : <>
        <p className={sent.existed ? 'outcome existed' : 'outcome'} role="status"><Icon name={sent.existed ? 'bookmarked' : 'ticked'} />{sent.existed ? 'Already in Collections' : 'Added to Collections'}</p>
        {row && <>
          <div>
            <p className="quiet">{[row.journalName, row.date].filter(Boolean).join(' · ')}</p>
            <h4>{row.title}</h4>
            {row.authors.length > 0 && <p className="quiet">{row.authors.length > 8 ? `${row.authors.slice(0, 8).join(', ')} and ${row.authors.length - 8} more` : row.authors.join(', ')}</p>}
          </div>
          <div className="labels"><RowLabels row={row} labels={view.labels} /></div>
        </>}
        <menu><span className="spring" />
          <button disabled={!row} onClick={() => { void weekly.open(row!.id); close() }}>Open Paper</button>
          <button className="main" onClick={close}>Done</button></menu>
      </>}
    </dialog>
  )
}
