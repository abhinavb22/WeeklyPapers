// Cell's whole issue as one download. Ported from CellFullIssueBar in App/Views/PaperListView.swift.
import type { View } from '../main/weekly'
import { sizeText } from './Files'
import { Icon } from './Icon'

const { weekly } = window.api
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

export const Watching = ({ until }: { until: number }) => <><span role="status">Watching Downloads until {time(until)}…</span><button className="plain" onClick={() => weekly.stopFullIssue()}>Stop</button></>

/** On Cell's page. */
export function FullIssueBar({ view: { fullIssues } }: { view: View }) {
  if (!fullIssues) return null
  const { here, papers, watching, problem } = fullIssues
  return (
    <div id="full-issue" className="bar">
      <Icon name="imports" />
      <span className="about">{problem && !watching ? problem
        : !here ? watching ? 'Click “Download full issue” on Cell’s page. The app picks it up from Downloads.' : 'Download the whole issue once, and its papers open here directly for 30 days.'
        : here < papers ? `Full issue here: ${here} of ${papers} papers open directly. Cell leaves out those your browser may not open, so sign in on cell.com through your institution and get it again.`
        : `Full issue here: all ${here} papers open directly, for 30 days after the download. Papers you save are kept.`}</span>
      <span className="spring" />
      {watching ? <Watching until={watching} /> : <button className="plain" onClick={() => weekly.getFullIssue()}>{here ? 'Get Again' : 'Get Full Issue…'}</button>}
    </div>
  )
}

/** In Settings. */
export function FullIssues({ view: { fullIssues } }: { view: View }) {
  if (!fullIssues) return null
  const { bundles, watching, problem } = fullIssues
  return (
    <>
      <h3>Full issues of Cell</h3>
      <p>Cell’s “Download full issue” has a PDF for each paper. Get it in your browser, and the app takes it from Downloads, so those papers open directly for 30 days.</p>
      {bundles.map((b) => <p key={b.name + b.until}><b>{b.name}</b>: {b.pdfs} {b.pdfs === 1 ? 'PDF' : 'PDFs'}, {sizeText(b.bytes)}, deleted on {new Date(b.until).toLocaleDateString()}</p>)}
      {problem && !watching && <p role="status">{problem}</p>}
      <div className="line">
        {watching ? <Watching until={watching} /> : <button onClick={() => weekly.getFullIssue()}>Get This Issue…</button>}
        {bundles.length > 0 && <><button onClick={() => weekly.showFullIssues()}>Show Folder</button><button onClick={() => weekly.deleteFullIssues()}>Delete Now…</button></>}
      </div>
    </>
  )
}
