import { useEffect, useRef, useState, type ReactNode } from 'react'
import { JOURNAL_FIELDS, JOURNALS, PUBMED_GROUPS } from '../core/journals'
import { FIELD_IDS, FIELDS } from '../core/papers'
import { PROXIES } from '../core/proxies'
import { newId, type Settings, type TitleFont } from '../core/settings'
import type { TopicGroup } from '../core/topics'
import type { View } from '../main/weekly'
import { Icon, type IconName } from './Icon'
import { PeopleSettings } from './PeopleSettings'

const TABS = { folder: 'Folder', downloads: 'Downloads', journals: 'Journals', topics: 'Topics', filters: 'Filters', pubmed: 'PubMed journals', people: 'People', browser: 'Browser', appearance: 'Appearance' }
const TAB_ICONS: Record<keyof typeof TABS, IconName> = { folder: 'folder', downloads: 'save', journals: 'book', topics: 'number', filters: 'filter', pubmed: 'books', people: 'people', browser: 'browser', appearance: 'text' }
export type SettingsTab = keyof typeof TABS
const change = (settings: Partial<Settings>) => void window.api.weekly.change(settings)

const TITLE_FONTS: Record<TitleFont, string> = {
  charter: 'Charter', iowan: 'Iowan Old Style', georgia: 'Georgia', baskerville: 'Baskerville', newYork: 'New York',
}

export function SettingsDialog({ view, tab, show, close }: { view: View; tab: SettingsTab; show: (tab: SettingsTab) => void; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current!.showModal(), [])
  const { settings } = view
  const pages: Record<SettingsTab, ReactNode> = {
    folder: <FolderPage view={view} />,
    downloads: <Downloads view={view} />,
    journals: <Journals view={view} />,
    topics: <Topics settings={settings} />,
    filters: <Filters settings={settings} />,
    pubmed: <PubMedJournals settings={settings} />,
    people: <PeopleSettings settings={settings} />,
    browser: <Browser />,
    appearance: <Appearance settings={settings} />,
  }
  return (
    <dialog id="settings" ref={dialog} onClose={close} aria-label="Settings">
      <div className="tabs" role="tablist">
        {(Object.keys(TABS) as SettingsTab[]).map((id) => (
          <button key={id} role="tab" aria-selected={id === tab} onClick={() => show(id)}><Icon name={TAB_ICONS[id]} />{TABS[id]}</button>
        ))}
      </div>
      <div className="page-body" role="tabpanel" key={tab}>{pages[tab]}</div>
      <menu><span className="spring" /><button onClick={() => dialog.current!.close()}>Done</button></menu>
    </dialog>
  )
}

function Check({ label, on, set }: { label: string; on: boolean; set: (on: boolean) => void }) {
  return <label className="check"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /> {label}</label>
}

const included = <T,>(items: T[], item: T, on: boolean) => on ? [...items, item] : items.filter((i) => i !== item)

function FolderPage({ view: { folder } }: { view: View }) {
  return (
    <>
      <h3>Your folder</h3>
      <p>{folder ? <><span className="path">{folder.path}</span>{folder.missing && ' (can’t be found)'}</> : 'None chosen yet.'}</p>
      <p>Saved PDFs go in its Papers folder. A folder the Mac app uses works too: its Collections, labels, reading list and settings can be brought in. The two apps don’t sync with each other yet.</p>
      <button onClick={() => window.api.run('folder')}>{folder ? 'Change Folder…' : 'Choose Folder…'}</button>
    </>
  )
}

function Downloads({ view: { settings, signedIn } }: { view: View }) {
  const known = Object.values(PROXIES).flat()
  const [other, setOther] = useState(false)
  const listed = known.find((p) => p.prefix === settings.proxyPrefix)?.name
  const chosen = other || (settings.proxyPrefix && !listed) ? 'other' : listed ?? ''
  return (
    <>
      <h3>Library access</h3>
      <p>Papers that aren’t open access are opened through your university library, where you sign in.</p>
      <label>University{' '}
        <select id="university" value={chosen} onChange={(e) => {
          setOther(e.target.value === 'other')
          if (e.target.value !== 'other') change({ proxyPrefix: known.find((p) => p.name === e.target.value)?.prefix ?? '' })
        }}>
          <option value="">None</option>
          {Object.entries(PROXIES).map(([country, list]) => (
            <optgroup key={country} label={country}>{list.map((p) => <option key={p.name}>{p.name}</option>)}</optgroup>
          ))}
          <option value="other">Another (enter its prefix)</option>
        </select>
      </label>
      {chosen === 'other' && <ProxyPrefix prefix={settings.proxyPrefix} />}
      <p>{signedIn ? `Sign-ins on publishers’ and library pages are kept, last on ${new Date(signedIn).toLocaleString()}.` : 'Not signed in. You’re asked to when a paper needs it.'}</p>
      {signedIn && <button onClick={() => window.api.weekly.forgetSignIn()}>Forget Sign-In</button>}
      <h3>PDFs you haven’t saved</h3>
      <p>Papers you open are kept in the app for 30 days, with your marks. Click Save File in the reader to keep one in your folder.</p>
    </>
  )
}

function ProxyPrefix({ prefix }: { prefix: string }) {
  const draft = useDraft(prefix, (value) => change({ proxyPrefix: value.trim() }))
  return <label className="line">Proxy prefix <input id="proxy-prefix" placeholder="https://login.ezproxy.yourschool.edu/login?url=" {...draft} /></label>
}

function Journals({ view: { settings, apiKey } }: { view: View }) {
  const [key, setKey] = useState('')
  const save = () => { void window.api.weekly.setApiKey(key); setKey('') }
  return (
    <>
      <h3>Weekly journals</h3>
      <div className="columns">
        {JOURNAL_FIELDS.map((field) => (
          <fieldset key={field.id}>
            <legend>{field.title}</legend>
            {field.journals.map((j) => (
              <Check key={j} label={JOURNALS[j].name} on={settings.enabledJournals.includes(j)}
                set={(on) => change({ enabledJournals: included(settings.enabledJournals, j, on) })} />
            ))}
          </fieldset>
        ))}
      </div>
      <h3>Papers for your topics</h3>
      <Check label="PubMed" on={settings.pubmedEnabled} set={(pubmedEnabled) => change({ pubmedEnabled })} />
      <Check label="bioRxiv preprints" on={settings.biorxivEnabled} set={(biorxivEnabled) => change({ biorxivEnabled })} />
      <Check label="medRxiv preprints" on={settings.medrxivEnabled} set={(medrxivEnabled) => change({ medrxivEnabled })} />
      <Check label="arXiv preprints" on={settings.arxivEnabled} set={(arxivEnabled) => change({ arxivEnabled })} />
      <h3>Springer Nature API key</h3>
      <p>Nature’s abstracts need a free key. <button className="link" onClick={() => window.api.weekly.openSpringerSite()}>Get a key…</button></p>
      <form className="line" onSubmit={(e) => { e.preventDefault(); save() }}>
        <input type="password" aria-label="Springer Nature API key" autoComplete="off" placeholder={apiKey.set ? 'A key is saved' : 'Paste your key'} value={key} onChange={(e) => setKey(e.target.value)} />
        <button disabled={!key.trim()}>Save</button>
        {apiKey.set && <button type="button" onClick={() => window.api.weekly.setApiKey('')}>Remove</button>}
      </form>
      {apiKey.temporary && <p>This computer has no keyring to protect the key, so it’s kept only until you quit.</p>}
    </>
  )
}

/** Saves when you leave the field (or close Settings), so topics aren't looked up at every keystroke. */
function useDraft(value: string, commit: (value: string) => void) {
  const [draft, setDraft] = useState(value)
  const latest = useRef({ draft, value, commit })
  useEffect(() => { latest.current = { draft, value, commit } })
  const save = () => { const now = latest.current; if (now.draft !== now.value) now.commit(now.draft) }
  useEffect(() => save, [])
  return { value: draft, onChange: (e: { target: { value: string } }) => setDraft(e.target.value), onBlur: save }
}

function Topics({ settings }: { settings: Settings }) {
  // Both fields of a topic can be saved in one go when Settings closes, so each starts from the newest list.
  const topics = useRef(settings.topics)
  useEffect(() => { topics.current = settings.topics }, [settings.topics])
  const set = (list: TopicGroup[]) => { topics.current = list; change({ topics: list }) }
  return (
    <>
      <p>Papers matching a topic’s keywords are tagged, and PubMed and the preprint servers are searched for them. Separate keywords with commas; end one with * to match any ending.</p>
      {settings.topics.map((t) => (
        <Topic key={t.id} topic={t}
          edit={(edits) => set(topics.current.map((o) => o.id === t.id ? { ...o, ...edits } : o))}
          remove={() => set(topics.current.filter((o) => o.id !== t.id))} />
      ))}
      <button id="add-topic" onClick={() => set([...topics.current, { id: newId(), name: 'New topic', keywords: '' }])}>Add Topic</button>
    </>
  )
}

function Topic({ topic, edit, remove }: { topic: TopicGroup; edit: (edits: Partial<TopicGroup>) => void; remove: () => void }) {
  const name = useDraft(topic.name, (value) => edit({ name: value.trim() || topic.name }))
  const keywords = useDraft(topic.keywords, (value) => edit({ keywords: value }))
  return (
    <fieldset className="topic">
      <div className="line">
        <input aria-label="Topic name" {...name} />
        <button onClick={remove}>Remove</button>
      </div>
      <textarea aria-label={`Keywords for ${topic.name}`} rows={2} placeholder="mitochondri*, mtDNA" {...keywords} />
      <div className="line">
        <Check label="PubMed" on={topic.includePubMed !== false} set={(includePubMed) => edit({ includePubMed })} />
        <Check label="only chosen journals" on={topic.restrictPubMed !== false} set={(restrictPubMed) => edit({ restrictPubMed })} />
        <Check label="bioRxiv" on={topic.includeBioRxiv !== false} set={(includeBioRxiv) => edit({ includeBioRxiv })} />
        <Check label="medRxiv" on={topic.includeMedRxiv !== false} set={(includeMedRxiv) => edit({ includeMedRxiv })} />
        <Check label="arXiv" on={topic.includeArXiv !== false} set={(includeArXiv) => edit({ includeArXiv })} />
      </div>
    </fieldset>
  )
}

function Filters({ settings }: { settings: Settings }) {
  return (
    <>
      <h3>Subject areas</h3>
      <p>A paper is skipped only when every area it belongs to is unticked.</p>
      <div className="columns">
        {FIELD_IDS.map((f) => (
          <Check key={f} label={FIELDS[f]} on={!settings.excludedFields.includes(f)}
            set={(on) => change({ excludedFields: included(settings.excludedFields, f, !on) })} />
        ))}
      </div>
      <h3>Skipped papers</h3>
      <label>Show them{' '}
        <select value={settings.filteredDisplay} onChange={(e) => change({ filteredDisplay: e.target.value as Settings['filteredDisplay'] })}>
          <option value="dim">dimmed, at the bottom</option>
          <option value="hide">not at all</option>
        </select>
      </label>
    </>
  )
}

function PubMedJournals({ settings }: { settings: Settings }) {
  const [name, setName] = useState('')
  const { customPubmedJournals: custom, pubmedJournalsOff: off } = settings
  const add = () => {
    const journal = name.trim().replaceAll('"', '')
    if (journal && !custom.includes(journal)) change({ customPubmedJournals: [...custom, journal] })
    setName('')
  }
  return (
    <>
      <p>PubMed is searched for your topics in these journals. Changes count from the next check on Sunday.</p>
      <h3>Your own</h3>
      {custom.map((j) => <div className="line" key={j}>{j} <button onClick={() => change({ customPubmedJournals: custom.filter((c) => c !== j) })}>Remove</button></div>)}
      <form className="line" onSubmit={(e) => { e.preventDefault(); add() }}>
        <input aria-label="Journal abbreviation" placeholder="PubMed abbreviation, e.g. J Pediatr" value={name} onChange={(e) => setName(e.target.value)} />
        <button disabled={!name.trim()}>Add</button>
      </form>
      {PUBMED_GROUPS.map((g) => (
        <fieldset key={g.name}>
          <legend>{g.name}</legend>
          <div className="columns">
            {g.journals.map((j) => <Check key={j} label={j} on={!off.includes(j)} set={(on) => change({ pubmedJournalsOff: included(off, j, !on) })} />)}
          </div>
        </fieldset>
      ))}
    </>
  )
}

function Browser() {
  const [links, setLinks] = useState({ can: false, on: false })
  const [problem, setProblem] = useState(false)
  const look = () => window.api.browser.links().then(setLinks)
  useEffect(() => { void look() }, [])
  return (
    <>
      <p>A button in your browser that adds the paper you’re looking at to Collections.</p>
      <h3>1. Links from the browser</h3>
      <label className="check"><input type="checkbox" checked={links.on} disabled={!links.can} onChange={(e) => {
        void window.api.browser.takeLinks(e.target.checked).then((worked) => { setProblem(!worked); return look() })
      }} /> Open papers sent from the browser in this app</label>
      <p>{!links.can ? 'Only the installed app can do this.' : problem ? 'The system didn’t allow the change.'
        : navigator.platform.startsWith('Mac') ? 'If you also have the Mac and iPad version of Weekly Papers here, only one of the two gets them.' : 'The browser button needs this.'}</p>
      <h3>2. The button, for Chrome, Edge, Brave and others like them</h3>
      <ol>
        <li>In the browser, go to <b>chrome://extensions</b> and turn on <b>Developer mode</b>.</li>
        <li>Drag the <b>extension</b> folder onto that page. <button className="link" onClick={() => window.api.browser.showExtension()}>Show the Folder</button></li>
        <li>Click the puzzle piece in the browser’s toolbar and pin <b>Add to Weekly Papers</b>.</li>
      </ol>
      <p>The first time, the browser asks whether it may open Weekly Papers. You can also right-click a link to a paper. Only the page’s address, title and paper ids are read, when you click, and they go only to this app.</p>
    </>
  )
}

function Appearance({ settings }: { settings: Settings }) {
  return (
    <>
      <h3>Paper titles</h3>
      {(Object.keys(TITLE_FONTS) as TitleFont[]).map((font) => (
        <label className="check" key={font}>
          <input type="radio" name="title-font" checked={settings.titleFont === font} onChange={() => change({ titleFont: font })} />{' '}
          <span className="title-sample" data-title-font={font}>{TITLE_FONTS[font]}</span>
        </label>
      ))}
      <p>A font this computer doesn’t have is replaced by a similar one.</p>
    </>
  )
}
