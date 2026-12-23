// Settings ▸ People. Ported from PeopleSettings in App/Views/SettingsView.swift.
import { useRef, useState } from 'react'
import { byFirstName, PEOPLE_RANGES, personName, validOrcid, type PeopleRange, type Person } from '../core/people'
import type { OrcidSearch } from '../core/peopleSearch'
import { newId, type Settings } from '../core/settings'
import { Bare, change, Note, Popup, Radios, Row, Section, Switch } from './SettingsForm'

const { weekly } = window.api

export function PeopleSettings({ settings }: { settings: Settings }) {
  const { people } = settings
  return (
    <>
      <Section title="Following">
        {!people.length && <div className="row"><span className="value">No one yet.</span></div>}
        {byFirstName(people).map((p) => (
          <div className="row person" key={p.id}>
            <span className="form-label">{personName(p)}<br /><span className="caption">{details(p)}</span></span>
            <Bare icon="minusCircle" title="Remove" label={`Stop following ${personName(p)}`} onClick={() => change({ people: people.filter((o) => o.id !== p.id) })} />
          </div>
        ))}
      </Section>
      <Section>
        <Switch label="Only search the chosen PubMed journals" on={settings.peopleChosenJournalsOnly} set={(peopleChosenJournalsOnly) => change({ peopleChosenJournalsOnly })} />
        <Row label="Show their papers from">
          <Popup label="Show their papers from" id="people-range" value={settings.peopleRange} set={(range) => change({ peopleRange: range as PeopleRange })}>
            {Object.entries(PEOPLE_RANGES).map(([id, { title }]) => <option key={id} value={id}>{title}</option>)}
          </Popup>
        </Row>
      </Section>
      <Section title="People with an ORCID iD" footer="OpenAlex also finds papers missing the ORCID iD. Slower; may add a namesake’s paper.">
        <Row label="Find their papers with"><Radios label="Find their papers with" options={{ no: 'Europe PMC', yes: 'Europe PMC + OpenAlex' }} value={settings.peopleOpenAlex ? 'yes' : 'no'} set={(v) => change({ peopleOpenAlex: v === 'yes' })} /></Row>
      </Section>
      <AddPerson />
    </>
  )
}

const details = (p: Person) => [
  p.orcid ? ['ORCID', p.orcid, p.orcidInstitution && `· ${p.orcidInstitution}`].filter(Boolean).join(' ') : 'matched by name',
  p.affiliation && `affiliation: ${p.affiliation}`,
].filter(Boolean).join(' · ')

const FIELDS = {
  lastName: ['Surname', 'e.g. Chandel'],
  firstName: ['First name', 'e.g. Navdeep (more precise than initials)'],
  initials: ['Initials', 'if you don’t know the first name, e.g. NS'],
  affiliation: ['Affiliation word', 'optional, e.g. Northwestern, Tsinghua'],
} as const
const BLANK = { lastName: '', firstName: '', initials: '', affiliation: '' }

function AddPerson() {
  const [fields, setFields] = useState(BLANK)
  const [typedOrcid, setTypedOrcid] = useState('')
  const [search, setSearch] = useState<OrcidSearch | 'busy' | { error: string }>()
  const [picked, setPicked] = useState<string>()
  /** Counts edits, so an answer for a name typed earlier is dropped. */
  const edits = useRef(0)

  const typed = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.trim()])) as typeof BLANK
  const own = validOrcid(typedOrcid)
  const wrong = typedOrcid.trim() !== '' && !own
  const found = search && search !== 'busy' && 'records' in search ? search : undefined
  const reset = () => { edits.current++; setSearch(undefined); setPicked(undefined) }

  const find = async () => {
    reset()
    const edit = edits.current
    setSearch('busy')
    const answer = await weekly.searchOrcid({ id: '', ...typed }).catch(() => ({ error: 'Couldn’t reach the ORCID registry. Try again in a minute.' }))
    if (edit !== edits.current) return
    setSearch(answer)
    if ('pick' in answer) setPicked(answer.pick)
  }
  const add = () => {
    // An iD typed in by hand wins over one picked from the search.
    const orcidInstitution = own ? undefined : found?.records.find((r) => r.orcid === picked)?.employers[0]
    void weekly.follow({ id: newId(), ...typed, orcid: own ?? picked, orcidInstitution })
    reset()
    setFields(BLANK)
    setTypedOrcid('')
  }

  return (
    <form id="add-person" onSubmit={(e) => { e.preventDefault(); add() }}>
      <Section title="Add a person">
        {(Object.keys(FIELDS) as (keyof typeof FIELDS)[]).map((k) => (
          <label className="row halves" key={k}><span className="form-label">{FIELDS[k][0]}</span>
            <input className="field" id={`person-${k}`} placeholder={FIELDS[k][1]} value={fields[k]} onChange={(e) => { setFields({ ...fields, [k]: e.target.value }); reset() }} /></label>
        ))}
        <label className="row halves"><span className="form-label">ORCID</span>
          <input className="field" id="person-orcid" placeholder="optional, if you know it, e.g. 0000-0002-1825-0097" value={typedOrcid} onChange={(e) => setTypedOrcid(e.target.value)} /></label>
        {(wrong || own) && <div className="row"><span className={wrong ? 'caption red' : 'caption'}>{wrong ? 'Not a valid ORCID iD.' : 'Using this ORCID iD.'}</span></div>}
        <div className="row">
          <button type="button" className="button" disabled={!typed.lastName || search === 'busy'} onClick={() => void find()}>Find ORCID</button>
          {search === 'busy' && <span className="caption" role="status">Searching…</span>}
          <span className="form-spring" />
          <button className="button" disabled={!typed.lastName || !(typed.firstName || typed.initials) || wrong || search === 'busy'}>Add person</button>
        </div>
        {search && search !== 'busy' && 'error' in search && <div className="row"><Note icon="warning" className="hint orange">{search.error}</Note></div>}
        {found && !own && <Records found={found} affiliation={typed.affiliation} picked={picked} pick={setPicked} />}
      </Section>
    </form>
  )
}

function Records({ found: { records, total }, affiliation, picked, pick }: { found: OrcidSearch; affiliation: string; picked?: string; pick: (orcid?: string) => void }) {
  if (!records.length) return <div className="row"><span className="value hint" role="status">No ORCID record. Will follow by name.</span></div>
  const matched = records.some((r) => r.matchesAffiliation)
  const [text, warn] = picked && records.length === 1 ? ['One ORCID record found and selected.'] : picked && matched ? [`Matched “${affiliation}”. Check it’s right.`]
    : affiliation && !matched ? [`No match for “${affiliation}”. All records:`, true] : total > records.length ? [`${total} records. ✓ = affiliation match.`, true] : []
  return (
    <>
      {text && <div className="row"><span className={warn ? 'caption orange' : 'caption'} role="status">{text}</span></div>}
      <div className="row stack" role="radiogroup" aria-label="ORCID iD">
        <span>ORCID iD</span>
        <label className="choice"><input type="radio" name="orcid" checked={!picked} onChange={() => pick(undefined)} />No ORCID — match by name only</label>
        {records.map((r) => (
          <label className="choice" key={r.orcid}><input type="radio" name="orcid" checked={picked === r.orcid} onChange={() => pick(r.orcid)} />{r.matchesAffiliation && '✓ '}{r.name} · {r.employers.slice(0, 2).join(', ') || 'no employer listed'} · {r.orcid}</label>
        ))}
      </div>
    </>
  )
}
