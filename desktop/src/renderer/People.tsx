// Whose papers the People page shows. Ported from PeopleFilterBar in App/Views/PaperListView.swift.
import { useState } from 'react'
import { byFirstName, personName, type Person } from '../core/people'
import type { Row } from '../core/weekly'
import { Icon } from './Icon'
import { useModal } from './Labels'

/** Stands among the topics for papers by anyone followed. */
export const FOLLOWED = 'people'

/** chosen: ids of people; none means everyone. */
interface Choice { people: Person[]; rows: Row[]; chosen: string[]; choose: (ids: string[]) => void }

export function PeopleBar({ edit, ...choice }: Choice & { edit: () => void }) {
  const [picking, setPicking] = useState(false)
  const { chosen, choose } = choice
  const names = byFirstName(choice.people).filter((p) => chosen.includes(p.id)).map(personName)
  return (
    <div className="bar" role="group" aria-label="People">
      <span className="symbol" data-color="purple"><Icon name="people" /></span>
      <button className="chip" id="filter-people" data-color="purple" aria-pressed={names.length > 0} aria-expanded={picking} title="Choose whose papers to show" onClick={() => setPicking(true)}>
        {names.length > 1 ? `${names[0]} +${names.length - 1}` : names[0] ?? 'Everyone'}<Icon name="chevron" />
      </button>
      {names.length > 0 && <button className="link" onClick={() => choose([])}>Show all</button>}
      <span className="spring" />
      <button className="link" onClick={edit}><Icon name="settings" />Edit people</button>
      {picking && <PeoplePicker {...choice} close={() => setPicking(false)} />}
    </div>
  )
}

function PeoplePicker({ people, rows, chosen, choose, close }: Choice & { close: () => void }) {
  const dialog = useModal()
  return (
    <dialog className="picker popover" data-color="purple" ref={dialog} onClose={close} aria-label="People to show" onClick={(e) => { if (e.target === dialog.current) dialog.current.close() }}>
      <div className="choices">
        <label><input type="checkbox" className="round" checked={!chosen.length} onChange={() => choose([])} /><span className="name">Everyone</span><span className="count">{rows.length}</span></label>
        {byFirstName(people).map((p) => (
          <label key={p.id}>
            <input type="checkbox" className="round" checked={chosen.includes(p.id)} onChange={(e) => choose(e.target.checked ? [...chosen, p.id] : chosen.filter((id) => id !== p.id))} />
            <span className="name">{personName(p)}</span>
            <span className="count">{rows.filter((r) => r.people.includes(p.id)).length}</span>
          </label>
        ))}
      </div>
      <menu><span className="spring" /><button onClick={() => dialog.current!.close()}>Done</button></menu>
    </dialog>
  )
}
