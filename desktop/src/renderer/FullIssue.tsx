// Cell's whole issue as one download. Ported from CellFullIssueBar in App/Views/PaperListView.swift.
import type { View } from '../main/weekly'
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
