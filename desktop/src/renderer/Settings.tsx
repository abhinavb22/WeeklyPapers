import { useEffect, useRef, useState, type ReactNode } from 'react'
import { DEFAULT_BODY, DEFAULT_SUBJECT, EMAIL_FIELDS } from '../core/email'
import { ALL_JOURNALS_LIMIT } from '../core/importLimits'
import { ISSUE_JOURNALS, JOURNAL_FIELDS, JOURNALS, PUBMED_GROUPS } from '../core/journals'
import { FIELD_IDS, FIELDS } from '../core/papers'
import { PROXIES } from '../core/proxies'
import { clock, defaultSlots, describeSlots, slotsFor, weekdayName, withSlots, type Slot } from '../core/schedule'
import { newId, type PaperSelection, type Settings, type TitleFont } from '../core/settings'
import { termsOf, type TopicGroup } from '../core/topics'
import { usesSource } from '../core/weekly'
import { ROTATIONS } from '../core/widgets'
import type { BackupItem } from '../main/backups'
import type { TopicCount, View } from '../main/weekly'
import { FullIssues } from './FullIssue'
import { Icon, type IconName } from './Icon'
import { PeopleSettings } from './PeopleSettings'

const TABS = { folder: 'Folder', sync: 'Sync', downloads: 'Downloads', journals: 'Journals', topics: 'Topics', filters: 'Filters', pubmed: 'PubMed journals', people: 'People', email: 'Email', browser: 'Browser', widgets: 'Widgets', appearance: 'Appearance' }
const TAB_ICONS: Record<keyof typeof TABS, IconName> = { folder: 'folder', sync: 'refresh', downloads: 'save', journals: 'book', topics: 'number', filters: 'filter', pubmed: 'books', people: 'people', email: 'envelope', browser: 'browser', widgets: 'page', appearance: 'text' }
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
    sync: <SyncPage view={view} />,
    downloads: <Downloads view={view} />,
    journals: <Journals view={view} />,
    topics: <Topics settings={settings} />,
    filters: <Filters settings={settings} />,
    pubmed: <PubMedJournals settings={settings} />,
    people: <PeopleSettings settings={settings} />,
    email: <Email settings={settings} />,
    browser: <Browser />,
    widgets: view.widgets && <Widgets view={view} />,
    appearance: <Appearance settings={settings} />,
  }
  return (
    <dialog id="settings" ref={dialog} onClose={close} aria-label="Settings">
      <div className="tabs" role="tablist">
        {(Object.keys(TABS) as SettingsTab[]).filter((id) => pages[id]).map((id) => (
          <button key={id} role="tab" aria-selected={id === tab} onClick={() => show(id)}><Icon name={TAB_ICONS[id]} />{TABS[id]}</button>
        ))}
      </div>
      <div className="page-body" role="tabpanel" key={tab}>{pages[tab]}</div>
      <menu><span className="spring" /><button onClick={() => dialog.current!.close()}>Done</button></menu>
    </dialog>
  )
}

function Check({ label, on, set, disabled }: { label: string; on: boolean; set: (on: boolean) => void; disabled?: boolean }) {
  return <label className="check"><input type="checkbox" checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} /> {label}</label>
}

const included = <T,>(items: T[], item: T, on: boolean) => on ? [...items, item] : items.filter((i) => i !== item)

function FolderPage({ view: { folder, backup } }: { view: View }) {
  return (
    <>
      <h3>Your folder</h3>
      <p>{folder ? <><span className="path">{folder.path}</span>{folder.missing && ' (can’t be found)'}</> : 'None chosen yet.'}</p>
      <p>Saved PDFs go in its Papers folder. A folder the Mac app uses works too: its Collections, labels, reading list and settings can be brought in. To keep several computers the same, see Sync.</p>
      <button onClick={() => window.api.run('folder')}>{folder ? 'Change Folder…' : 'Choose Folder…'}</button>
      {folder && <Backup last={backup?.last} problem={backup?.problem} />}
    </>
  )
}

function Backup({ last, problem }: { last?: number; problem?: string }) {
  const [items, setItems] = useState<BackupItem[]>([])
  const [chosen, setChosen] = useState('')
  useEffect(() => { void window.api.weekly.backups().then(setItems) }, [last])
  // The newest one here is what the app has now.
  const earlier = items.filter((b) => !(b.here && b.id.endsWith('/latest.json')))
  const id = earlier.some((b) => b.id === chosen) ? chosen : ''
  return (
    <>
      <h3>Backup</h3>
      <p>Collections, labels, the reading list, Come back later, Dismissed and settings are backed up in your folder after every change, with a copy for each of the last seven days that had changes. PDFs, notes and citations are in the folder already. Your API key and library sign-in aren’t backed up.</p>
      {problem ? <p className="warn" role="status">{problem}</p> : last && <p role="status">Last backed up {new Date(last).toLocaleString()}</p>}
      {earlier.length > 0 && <div className="line">
        <select id="backup" aria-label="Earlier backups" value={id} onChange={(e) => setChosen(e.target.value)}>
          <option value="" disabled>Earlier backups</option>
          {earlier.map((b) => <option key={b.id} value={b.id}>{new Date(b.savedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · {b.papers} {b.papers === 1 ? 'paper' : 'papers'}{b.here ? '' : ` · ${b.name}`}</option>)}
        </select>
        <button disabled={!id} onClick={() => void window.api.weekly.restoreBackup(id)}>Restore…</button>
      </div>}
    </>
  )
}

function SyncPage({ view: { folder, sync } }: { view: View }) {
  if (!sync) return null
  return (
    <>
      <Check label="Sync this computer through my folder" on={sync.on} set={(on) => void window.api.weekly.turnSync(on)} disabled={!folder} />
      <p>Keeps Collections, labels, the reading list, Come back later, Dismissed and settings the same on all your computers, including Macs and iPads. PDFs, notes and citations are in the folder already. Your API key and library sign-in stay on this computer.</p>
      <h3>Folder</h3>
      {!folder ? <p>Choose a folder first, under Folder.</p> : <>
        <p><span className="path">{folder.path}</span></p>
        {sync.service ? <p className="good">In {sync.service}</p>
          : <p className="warn">This doesn’t look like a folder that iCloud Drive, Dropbox, Google Drive or OneDrive keeps in step. If another service does, ignore this.</p>}
      </>}
      {sync.on && <>
        <h3>Devices</h3>
        <div className="line"><span className="device">{sync.name}</span><span className="quiet">this computer</span></div>
        {sync.peers.map((p) => (
          <div className="line" key={p.id}>
            <span className="device">{p.name}</span>
            <span className="quiet">{p.updated ? `changed ${new Date(p.updated).toLocaleString()}` : 'joined'}</span>
            <button title="Removes this device’s sync file. What it shared stays." onClick={() => window.api.weekly.forgetDevice(p.id)}>Forget</button>
          </div>
        ))}
        {!sync.peers.length && <p>No other device yet. On the other one, choose the same folder and turn on sync.</p>}
        {sync.problem ? <p className="warn" role="status">{sync.problem}</p> : sync.last && <p>Last synced {new Date(sync.last).toLocaleTimeString()}</p>}
      </>}
    </>
  )
}

function Downloads({ view }: { view: View }) {
  const { settings, signedIn } = view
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
      <div className="line">
        {settings.proxyPrefix.trim() && <button onClick={() => window.api.weekly.signIn('library')}>Sign In to Your Library…</button>}
        <button title="Signs in to Nature’s journals through your institution" onClick={() => window.api.weekly.signIn('institution')}>Find My Institution…</button>
        {signedIn && <button onClick={() => window.api.weekly.forgetSignIn()}>Forget Sign-In</button>}
      </div>
      <h3>Automatic downloads</h3>
      {([['openAccess', 'Open-access papers automatically'], ['none', 'Only papers I open or save']] as const).map(([level, title]) => (
        <label className="check" key={level}>
          <input type="radio" name="download-level" checked={settings.downloadLevel === level} onChange={() => change({ downloadLevel: level })} /> {title}
        </label>
      ))}
      <p>Research and reviews in Nature’s journals. Other sites don’t give PDFs to an app.</p>
      {settings.downloadLevel === 'openAccess' && <WhichPapers title="Which papers" selection={settings.downloadSelection} topics={settings.topics} choose={(downloadSelection) => change({ downloadSelection })} none="Nothing is ticked, so nothing is downloaded." />}
      <FullIssues view={view} />
      <h3>PDFs you haven’t saved</h3>
      <p>Papers you open are kept in the app for 30 days, with your marks. Click Save File in the reader to keep one in your folder.</p>
    </>
  )
}

function WhichPapers({ title, selection, topics, choose, none }: { title: string; selection: PaperSelection; topics: TopicGroup[]; choose: (selection: PaperSelection) => void; none: string }) {
  const set = (edits: Partial<PaperSelection>) => choose({ ...selection, ...edits })
  return (
    <fieldset>
      <legend>{title}</legend>
      <Check label="Everything this week (after the filters)" on={selection.allThisWeek} set={(allThisWeek) => set({ allThisWeek })} />
      {!selection.allThisWeek && <>
        <Check label="By people you follow" on={selection.people === true} set={(people) => set({ people })} />
        {topics.map((t) => <Check key={t.id} label={t.name} on={selection.topicIDs.includes(t.id)} set={(on) => set({ topicIDs: included(selection.topicIDs, t.id, on) })} />)}
        {!selection.people && !topics.some((t) => selection.topicIDs.includes(t.id)) && <p>{none}</p>}
      </>}
    </fieldset>
  )
}

function ProxyPrefix({ prefix }: { prefix: string }) {
  const draft = useDraft(prefix, (value) => change({ proxyPrefix: value.trim() }))
  return <label className="line">Proxy prefix <input id="proxy-prefix" placeholder="https://login.ezproxy.yourschool.edu/login?url=" {...draft} /></label>
}

function Journals({ view: { settings, apiKey } }: { view: View }) {
  const [key, setKey] = useState('')
  const [test, setTest] = useState<{ ok: boolean; message: string } | 'running'>()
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
        <input type="password" aria-label="Springer Nature API key" autoComplete="off" placeholder={apiKey.set ? 'A key is saved' : 'Paste your key'} value={key} onChange={(e) => { setKey(e.target.value); setTest(undefined) }} />
        <button disabled={!key.trim()}>Save</button>
        <button type="button" disabled={test === 'running' || (!key.trim() && !apiKey.set)} onClick={() => { setTest('running'); void window.api.weekly.testApiKey(key).then(setTest) }}>Test</button>
        {apiKey.set && <button type="button" onClick={() => window.api.weekly.setApiKey('')}>Remove</button>}
      </form>
      {test && <p role="status" className={test === 'running' ? undefined : test.ok ? 'good' : 'bad'}>{test === 'running' ? 'Testing…' : test.message}</p>}
      {apiKey.temporary && <p>This computer has no keyring to protect the key, so it’s kept only until you quit.</p>}
      <h3>Update times</h3>
      <p>When new papers are looked for while the app is open. Times missed are caught up when you open it.</p>
      {ISSUE_JOURNALS.filter((j) => settings.enabledJournals.includes(j)).map((j) => <Times key={j} source={j} name={JOURNALS[j].name} settings={settings} />)}
      {(settings.pubmedEnabled || settings.biorxivEnabled || settings.medrxivEnabled || settings.arxivEnabled) && <Times source="pubmed" name="PubMed and preprints" settings={settings} />}
      <Times source="people" name="People" settings={settings} />
    </>
  )
}

/** When a source is checked: a day and hour each. */
function Times({ source, name, settings: { updateSchedules } }: { source: string; name: string; settings: Settings }) {
  const slots = slotsFor(source, updateSchedules)
  const set = (list?: Slot[]) => change({ updateSchedules: withSlots(updateSchedules, source, list) })
  const edit = (i: number, edits: Partial<Slot>) => set(slots.map((s, at) => at === i ? { ...s, ...edits } : s))
  return (
    <div className="times" role="group" aria-label={`Update times for ${name}`}>
      <span className="name">{name}</span>
      <div>
        {slots.map((slot, i) => (
          <div className="line" key={i}>
            <select aria-label="Day" value={slot.weekday} onChange={(e) => edit(i, { weekday: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5, 6, 7].map((d) => <option key={d} value={d}>{weekdayName(d, 'long')}</option>)}
            </select>
            <select aria-label="Time" value={slot.hour} onChange={(e) => edit(i, { hour: Number(e.target.value) })}>
              {Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{clock(hour)}</option>)}
            </select>
            <button className="link" aria-label="Remove this time" title="Remove this time" disabled={slots.length === 1} onClick={() => set(slots.filter((_, at) => at !== i))}><Icon name="minus" /></button>
          </div>
        ))}
        <div className="line">
          <button className="link" disabled={slots.length >= 7} onClick={() => set([...slots, slots.at(-1)!])}><Icon name="plus" />Add a time</button>
          {updateSchedules[source] && <button className="link" title={`Back to ${describeSlots(defaultSlots(source))}`} onClick={() => set()}>Default</button>}
        </div>
      </div>
    </div>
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
        <Topic key={t.id} topic={t} settings={settings}
          edit={(edits) => set(topics.current.map((o) => o.id === t.id ? { ...o, ...edits } : o))}
          remove={() => set(topics.current.filter((o) => o.id !== t.id))} />
      ))}
      <button id="add-topic" onClick={() => set([...topics.current, { id: newId(), name: 'New topic', keywords: '' }])}>Add Topic</button>
    </>
  )
}

function Topic({ topic, settings, edit, remove }: { topic: TopicGroup; settings: Settings; edit: (edits: Partial<TopicGroup>) => void; remove: () => void }) {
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
      <TopicTest topic={{ ...topic, keywords: keywords.value }} settings={settings} />
    </fieldset>
  )
}

/** Counts last week's papers in each source ticked, with a hint when PubMed brings too many or very few. */
function TopicTest({ topic, settings }: { topic: TopicGroup; settings: Settings }) {
  /** Missing: still coming. null: the source didn't answer. */
  const [counts, setCounts] = useState<Partial<Record<TopicCount, number | null>>>()
  const [tested, setTested] = useState('')
  const run = useRef(0)
  const pubmed = usesSource(settings, 'pubmed', topic)
  const preprints = (['biorxiv', 'medrxiv', 'arxiv'] as const).filter((s) => usesSource(settings, s, topic))
  const sources: TopicCount[] = [...(pubmed ? ['pubmedSelect', 'pubmedAll'] as const : []), ...preprints]
  // Counts for other keywords or journals would mislead.
  const about = JSON.stringify([topic.keywords, sources, settings.pubmedJournalsOff, settings.customPubmedJournals])
  const shown = tested === about ? counts : undefined
  const test = () => {
    const mine = ++run.current
    setTested(about)
    setCounts({})
    for (const source of sources) void window.api.weekly.countTopic(source, topic).then((n) => { if (run.current === mine) setCounts((c) => ({ ...c, [source]: n ?? null })) })
  }
  const n = (source: TopicCount) => { const count = shown?.[source]; return count === undefined ? '…' : count === null ? 'no answer' : count.toLocaleString() }
  const select = shown?.pubmedSelect, all = shown?.pubmedAll
  const hint = typeof all !== 'number' || !pubmed ? undefined
    : topic.restrictPubMed === false ? all > ALL_JOURNALS_LIMIT && `Over ${ALL_JOURNALS_LIMIT} PubMed papers a week; only the newest ${ALL_JOURNALS_LIMIT} are kept. Try only the chosen journals.`
    : typeof select === 'number' && select <= 3 && all > select && all <= ALL_JOURNALS_LIMIT && `Rare in your chosen journals. Untick “only chosen journals” to get all ${all}.`
  const testing = shown !== undefined && sources.some((s) => shown[s] === undefined)
  return (
    <div className="line">
      <button title="Count last week’s papers for these keywords in each source" disabled={testing || !sources.length || !termsOf(topic).length} onClick={test}>Test</button>
      {shown && <span className="quiet" role="status">Last week: {[...(pubmed ? [`PubMed ${n('pubmedSelect')} in chosen journals, ${n('pubmedAll')} in all`] : []), ...preprints.map((s) => `${JOURNALS[s].name} ${n(s)}`)].join(' · ')}</span>}
      {hint && <span className="quiet hint">{hint}</span>}
    </div>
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
      <p>PubMed is searched for your topics in these journals. Changes count from the next check.</p>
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

function Email({ settings }: { settings: Settings }) {
  const subject = useDraft(settings.emailSubject, (emailSubject) => change({ emailSubject }))
  const body = useDraft(settings.emailBody, (emailBody) => change({ emailBody }))
  const [preview, setPreview] = useState<{ subject: string; body: string }>()
  useEffect(() => {
    let latest = true
    void window.api.weekly.previewEmail({ emailSubject: subject.value, emailBody: body.value }).then((p) => { if (latest) setPreview(p) })
    return () => { latest = false }
  }, [subject.value, body.value])
  const setBoth = (emailSubject: string, emailBody: string) => {
    subject.onChange({ target: { value: emailSubject } })
    body.onChange({ target: { value: emailBody } })
    change({ emailSubject, emailBody })
  }
  /** At the end, on its own word or line. */
  const withField = (text: string, field: string, separator: string) => `${text}${!text || text.endsWith(separator) ? '' : separator}{${field}}`
  const insert = (label: string, add: (field: string) => void) => (
    <select aria-label={label} value="" onChange={(e) => add(e.target.value)}>
      <option value="" disabled>Insert field</option>
      {EMAIL_FIELDS.map((f) => <option key={f} value={f.toLowerCase()}>{f[0].toUpperCase() + f.slice(1)}</option>)}
    </select>
  )
  return (
    <>
      <p>What the envelope button writes. The words in braces are filled in from the paper; ones it doesn’t have are left out. You add who it’s for and send it yourself.</p>
      <h3>Subject</h3>
      <div className="line"><input id="email-subject" aria-label="Subject" {...subject} />{insert('Insert a field in the subject', (f) => setBoth(withField(subject.value, f, ' '), body.value))}</div>
      <h3>Body</h3>
      <textarea id="email-body" aria-label="Body" rows={6} {...body} />
      <div className="line">
        {insert('Insert a field in the body', (f) => setBoth(subject.value, withField(body.value, f, '\n')))}
        <button disabled={subject.value === DEFAULT_SUBJECT && body.value === DEFAULT_BODY} onClick={() => setBoth(DEFAULT_SUBJECT, DEFAULT_BODY)}>Restore Defaults</button>
      </div>
      <h3>Preview</h3>
      {preview ? <div className="email-preview"><b>{preview.subject}</b><div>{preview.body}</div></div> : <p>A preview appears once this week’s papers have loaded.</p>}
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

function Widgets({ view: { settings, widgets } }: { view: View }) {
  const journals = ISSUE_JOURNALS.filter((j) => settings.enabledJournals.includes(j))
  return (
    <>
      <p>To add a widget, right-click the desktop and choose Edit Widgets, then search for Weekly Papers. There’s one for this week’s news and one for your reading list.</p>
      <h3>News from</h3>
      {journals.map((j) => <Check key={j} label={JOURNALS[j].name} on={settings.widgetJournals.includes(j)} set={(on) => change({ widgetJournals: included(settings.widgetJournals, j, on) })} />)}
      <p>{journals.length ? 'Shows each issue’s news and other non-research pages, unfiltered.' : 'Tick journals under Journals first.'}</p>
      <WhichPapers title="Show papers from" selection={settings.widgetSelection} topics={settings.topics} choose={(widgetSelection) => change({ widgetSelection })} none="Nothing is ticked, so topics and people add nothing." />
      <label>Change paper every{' '}
        <select id="rotation" value={settings.rotationMinutes} onChange={(e) => change({ rotationMinutes: Number(e.target.value) })}>
          {Object.entries(ROTATIONS).map(([minutes, title]) => <option key={minutes} value={minutes}>{title}</option>)}
        </select>
      </label>
      <h3>Summaries</h3>
      {([['nature', 'Publisher’s abstract'], ['ai', 'Apple Intelligence summary']] as const).map(([source, title]) => (
        <label className="check" key={source}><input type="radio" name="summary-source" checked={settings.summarySource === source} onChange={() => change({ summarySource: source })} /> {title}</label>
      ))}
      {settings.summarySource === 'ai' && (widgets?.noSummaries ? <p className="warn">{widgets.noSummaries}</p>
        : widgets?.summarizing ? <p role="status">Writing summaries…</p> : <button onClick={() => window.api.weekly.rewriteSummaries()}>Rewrite AI Summaries</button>)}
      <p>AI summaries (✦) are written on this Mac, only for papers in the widget. They can get details wrong.</p>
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
