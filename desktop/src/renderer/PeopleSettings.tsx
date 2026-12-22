// Settings ▸ People. Ported from PeopleSettings in App/Views/SettingsView.swift.
import { useRef, useState } from 'react'
import { byFirstName, PEOPLE_RANGES, personName, validOrcid, type PeopleRange, type Person } from '../core/people'
import type { OrcidSearch } from '../core/peopleSearch'
import { newId, type Settings } from '../core/settings'

const { weekly } = window.api

export function PeopleSettings({ settings }: { settings: Settings }) {
  const { people } = settings
  return (
    <>
      <h3>Following</h3>
      {!people.length && <p>No one yet.</p>}
      {byFirstName(people).map((p) => (
        <div className="person" key={p.id}>
          <span>{personName(p)}<small>{details(p)}</small></span>
          <button aria-label={`Stop following ${personName(p)}`} onClick={() => weekly.change({ people: people.filter((o) => o.id !== p.id) })}>Remove</button>
        </div>
      ))}
      <AddPerson />
      <h3>Their papers</h3>
      <label>Show their papers from{' '}
        <select id="people-range" value={settings.peopleRange} onChange={(e) => weekly.change({ peopleRange: e.target.value as PeopleRange })}>
          {Object.entries(PEOPLE_RANGES).map(([id, { title }]) => <option key={id} value={id}>{title}</option>)}
        </select>
      </label>
      <label className="check"><input type="checkbox" checked={settings.peopleChosenJournalsOnly} onChange={(e) => weekly.change({ peopleChosenJournalsOnly: e.target.checked })} /> Only search the chosen PubMed journals</label>
      <h3>People with an ORCID iD</h3>
      <div role="radiogroup" aria-label="Find their papers with">
        {[false, true].map((openAlex) => (
          <label className="check" key={String(openAlex)}>
            <input type="radio" name="people-source" checked={settings.peopleOpenAlex === openAlex} onChange={() => weekly.change({ peopleOpenAlex: openAlex })} /> {openAlex ? 'Europe PMC + OpenAlex' : 'Europe PMC'}
          </label>
        ))}
      </div>
      <p>OpenAlex also finds papers missing the ORCID iD. Slower; may add a namesake’s paper.</p>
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
      <fieldset>
        <legend>Add a person</legend>
        <div className="fields">
          {(Object.keys(FIELDS) as (keyof typeof FIELDS)[]).map((k) => [
            <label key={k} htmlFor={`person-${k}`}>{FIELDS[k][0]}</label>,
            <input key={`${k}-input`} id={`person-${k}`} placeholder={FIELDS[k][1]} value={fields[k]} onChange={(e) => { setFields({ ...fields, [k]: e.target.value }); reset() }} />,
          ])}
          <label htmlFor="person-orcid">ORCID iD</label>
          <input id="person-orcid" placeholder="optional, if you know it, e.g. 0000-0002-1825-0097" value={typedOrcid} onChange={(e) => setTypedOrcid(e.target.value)} />
        </div>
        {wrong && <p className="bad">Not a valid ORCID iD.</p>}
        {search && search !== 'busy' && 'error' in search && <p className="bad" role="status">{search.error}</p>}
        {found && !own && <Records found={found} affiliation={typed.affiliation} picked={picked} pick={setPicked} />}
        <menu>
          <button type="button" disabled={!typed.lastName || search === 'busy'} onClick={() => void find()}>{search === 'busy' ? 'Searching…' : 'Find ORCID'}</button>
          <span className="spring" />
          <button disabled={!typed.lastName || !(typed.firstName || typed.initials) || wrong || search === 'busy'}>Add Person</button>
        </menu>
      </fieldset>
    </form>
  )
}

function Records({ found: { records, total }, affiliation, picked, pick }: { found: OrcidSearch; affiliation: string; picked?: string; pick: (orcid?: string) => void }) {
  if (!records.length) return <p role="status">No ORCID record. Will follow by name.</p>
  const matched = records.some((r) => r.matchesAffiliation)
  return (
    <div role="radiogroup" aria-label="ORCID records">
      <p role="status">{picked && records.length === 1 ? 'One ORCID record found and selected.'
        : matched ? `✓ marks people who work at “${affiliation}”. Check it’s the right one.`
        : affiliation ? `No match for “${affiliation}”. All records:`
        : total > records.length ? `${total} people have this name. An affiliation word narrows them down.` : 'Choose the right one:'}</p>
      <label className="check"><input type="radio" name="orcid" checked={!picked} onChange={() => pick(undefined)} /> No ORCID iD: match by name only</label>
      {records.map((r) => (
        <label className="check" key={r.orcid}>
          <input type="radio" name="orcid" checked={picked === r.orcid} onChange={() => pick(r.orcid)} /> {r.matchesAffiliation && '✓ '}{r.name} · {r.employers.slice(0, 2).join(', ') || 'no employer listed'} · {r.orcid}
        </label>
      ))}
    </div>
  )
}
