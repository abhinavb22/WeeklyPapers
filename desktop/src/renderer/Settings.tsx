// The Settings window. Ported from App/Views/SettingsView.swift, SyncSettings.swift and GuideViews.swift, and meant to look the same.
// What only this app has gets a tab of its own at the end: Browser and Backup.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { DEFAULT_BODY, DEFAULT_SUBJECT, EMAIL_FIELDS } from '../core/email'
import { ALL_JOURNALS_LIMIT } from '../core/importLimits'
import { ISSUE_JOURNALS, JOURNAL_FIELDS, JOURNALS, PUBMED_GROUPS } from '../core/journals'
import { FIELD_IDS, FIELDS } from '../core/papers'
import { PROXIES } from '../core/proxies'
import { clock, defaultSlots, describeSlots, slotsFor, weekdayName, withSlots, type Slot } from '../core/schedule'
import { activePubMedJournals, newId, type PaperSelection, type Settings, type SettingsTab, type TitleFont } from '../core/settings'
import { termsOf, type TopicGroup } from '../core/topics'
import { usesSource } from '../core/weekly'
import type { BackupItem } from '../main/backups'
import type { TopicCount, View } from '../main/weekly'
import { sizeText } from './Files'
import { GUIDE } from './guide'
import { Icon, type IconName } from './Icon'
import { PeopleSettings } from './PeopleSettings'
import { useRemembered } from './remembered'
import { ago, Bare, change, Check, Note, Popup, Radios, Row, Section, Switch, useDraft } from './SettingsForm'
import './settings.css'

const { weekly } = window.api
const mac = navigator.platform.startsWith('Mac')
const TABS: Record<SettingsTab, [title: string, icon: IconName]> = {
  data: ['Data', 'key'], filters: ['Filters', 'filterCircle'], downloads: ['Downloads', 'downloadCircle'], pubmed: ['PubMed', 'booksLine'], people: ['People', 'peopleLine'],
  email: ['Email', 'envelope'], widget: ['Widget', 'rectangles'], appearance: ['Appearance', 'letters'], sync: ['Sync', 'syncArrows'], guide: ['Guide', 'bookOpen'],
  browser: ['Browser', 'browser'], backup: ['Backup', 'archive'],
}

export function SettingsWindow() {
  const [view, setView] = useState<View>()
  const [tab, setTab] = useState<SettingsTab>('data')
  const [scrolled, setScrolled] = useState(false)
  const [topic, setTopic] = useRemembered<string>('guideTopic', GUIDE[0].id)
  const show = (to: SettingsTab) => { setTab(to); setScrolled(false) }
  useEffect(() => {
    weekly.onView(setView)
    void Promise.all([weekly.view(), window.api.settings.firstTab()]).then(([now, first]) => { if (first) setTab(first); setView(now) })
    window.api.onCommand((command) => { if (command === 'undo' || command === 'redo') document.execCommand(command) })
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') window.close() }
    window.addEventListener('keydown', escape)
    const stop = window.api.settings.onTab(show)
    return () => { stop(); window.removeEventListener('keydown', escape) }
  }, [])
  useEffect(() => { document.title = TABS[tab][0] }, [tab])
  if (!view) return <main id="settings" />
  const { settings } = view
  const pages: Record<SettingsTab, () => ReactNode> = {
    data: () => <Data view={view} />, filters: () => <Filters settings={settings} />, downloads: () => <Downloads view={view} show={show} />, pubmed: () => <PubMed settings={settings} />,
    people: () => <PeopleSettings settings={settings} />, email: () => <Email settings={settings} />, widget: () => <Widget view={view} />, appearance: () => <Appearance settings={settings} />,
    sync: () => <Sync view={view} guide={() => { setTopic('sync'); show('guide') }} />, guide: () => <Guide topic={topic} choose={setTopic} />, browser: () => <Browser />, backup: () => <Backup view={view} />,
  }
  return (
    <main id="settings" className={scrolled ? 'scrolled' : undefined}>
      <header>
        <h1>{TABS[tab][0]}</h1>
        <div role="tablist">
          {(Object.keys(TABS) as SettingsTab[]).filter((id) => id !== 'widget' || view.widgets).map((id) => (
            <button key={id} role="tab" aria-selected={id === tab} onClick={() => show(id)}><Icon name={TABS[id][1]} />{TABS[id][0]}</button>
          ))}
        </div>
      </header>
      {tab === 'guide' ? pages.guide() : <div className="form" role="tabpanel" key={tab} onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}>{pages[tab]()}</div>}
    </main>
  )
}

const included = <T,>(items: T[], item: T, on: boolean) => on ? [...items, item] : items.filter((i) => i !== item)

// MARK: Data

function Data({ view: { settings, apiKey } }: { view: View }) {
  const anyTopicSource = settings.pubmedEnabled || settings.biorxivEnabled || settings.medrxivEnabled || settings.arxivEnabled
  return (
    <>
      <Section title={`Weekly Journals (${settings.enabledJournals.length} on)`}>
        {JOURNAL_FIELDS.map((field) => (
          <div className="row form-top halves" key={field.id}>
            <span className="form-label">{field.title}</span>
            <div className="checks">
              {field.journals.map((j) => <Check key={j} label={JOURNALS[j].name} on={settings.enabledJournals.includes(j)} set={(on) => change({ enabledJournals: included(settings.enabledJournals, j, on) })} />)}
            </div>
          </div>
        ))}
      </Section>
      <Section title="PubMed"><Switch label="Add PubMed papers to topic views" on={settings.pubmedEnabled} set={(pubmedEnabled) => change({ pubmedEnabled })} /></Section>
      <Section title="bioRxiv"><Switch label="Add bioRxiv preprints for your topics" on={settings.biorxivEnabled} set={(biorxivEnabled) => change({ biorxivEnabled })} /></Section>
      <Section title="medRxiv"><Switch label="Add medRxiv preprints for your topics" on={settings.medrxivEnabled} set={(medrxivEnabled) => change({ medrxivEnabled })} /></Section>
      <Section title="arXiv"><Switch label="Add arXiv preprints for your topics" on={settings.arxivEnabled} set={(arxivEnabled) => change({ arxivEnabled })} /></Section>
      <Section title="Nature abstracts" footer={apiKey.temporary ? 'Free key. This computer has no keyring to protect it, so it’s kept only until you quit.' : mac ? 'Free key. Stored in your Keychain.' : 'Free key. Stored encrypted on this computer.'}>
        <ApiKey saved={apiKey.set} />
        <div className="row"><button className="text-link" onClick={() => weekly.openSpringerSite()}>Get a free key at dev.springernature.com</button></div>
      </Section>
      <Section title="Update Times">
        {ISSUE_JOURNALS.filter((j) => settings.enabledJournals.includes(j)).map((j) => <Times key={j} source={j} name={JOURNALS[j].name} settings={settings} />)}
        {anyTopicSource && <Times source="pubmed" name="PubMed & preprints" settings={settings} />}
        <Times source="people" name="People" settings={settings} />
      </Section>
    </>
  )
}

/** The key itself never comes back to a page, so a saved one shows as dots. */
const DOTS = '•'.repeat(32)

function ApiKey({ saved }: { saved: boolean }) {
  const shown = saved ? DOTS : ''
  const [typed, setTyped] = useState<string>()
  const [test, setTest] = useState<{ ok: boolean; message: string } | 'running'>()
  const key = typed?.trim()
  const save = () => { if (key !== undefined) { void weekly.setApiKey(key); setTyped(undefined) } }
  return (
    <form className="row stack" onSubmit={(e) => { e.preventDefault(); save() }}>
      <span>Springer Nature API key</span>
      <div style={{ display: 'flex', gap: 8 }}>
        <input className="field" type={typed === undefined ? 'text' : 'password'} aria-label="API key" autoComplete="off" spellCheck={false} placeholder="Paste your key" value={typed ?? shown}
          onFocus={(e) => e.target.select()} onChange={(e) => { setTyped(e.target.value.replaceAll('•', '')); setTest(undefined) }} />
        <button className="button" disabled={typed === undefined || (!key && !saved)}>Save</button>
        <button className="button" type="button" disabled={test === 'running' || (typed === undefined ? !saved : !key)} onClick={() => { setTest('running'); void weekly.testApiKey(key ?? '').then(setTest) }}>Test</button>
      </div>
      {test && (test === 'running' ? <span className="caption" role="status">Testing…</span> : <Note icon={test.ok ? 'ticked' : 'warning'} className={test.ok ? 'hint green' : 'hint red'}>{test.message}</Note>)}
    </form>
  )
}

/** When a source is checked: a day and hour each. */
function Times({ source, name, settings: { updateSchedules } }: { source: string; name: string; settings: Settings }) {
  const slots = slotsFor(source, updateSchedules)
  const set = (list?: Slot[]) => change({ updateSchedules: withSlots(updateSchedules, source, list) })
  const edit = (i: number, edits: Partial<Slot>) => set(slots.map((s, at) => at === i ? { ...s, ...edits } : s))
  return (
    <div className="row form-top" role="group" aria-label={`Update times for ${name}`}>
      <span className="form-label">{name}</span>
      <div className="times">
        {slots.map((slot, i) => (
          <div className="time" key={i}>
            <Popup label="Day" value={slot.weekday} set={(d) => edit(i, { weekday: Number(d) })}>{[1, 2, 3, 4, 5, 6, 7].map((d) => <option key={d} value={d}>{weekdayName(d, 'long')}</option>)}</Popup>
            <Popup label="Time" value={slot.hour} set={(h) => edit(i, { hour: Number(h) })}>{Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{clock(hour)}</option>)}</Popup>
            <Bare icon="minusCircle" title="Remove this time" disabled={slots.length === 1} onClick={() => set(slots.filter((_, at) => at !== i))} />
          </div>
        ))}
        <div>
          {updateSchedules[source] && <button className="text-link hint" title={`Back to ${describeSlots(defaultSlots(source))}`} onClick={() => set()}>Default</button>}
          <Bare icon="plusCircle" title="Add another check time" disabled={slots.length >= 7} onClick={() => set([...slots, slots.at(-1)!])} />
        </div>
      </div>
    </div>
  )
}

// MARK: Filters

function Filters({ settings }: { settings: Settings }) {
  // Both fields of a topic can be saved in one go when Settings closes, so each starts from the newest list.
  const topics = useRef(settings.topics)
  useEffect(() => { topics.current = settings.topics }, [settings.topics])
  const set = (list: TopicGroup[]) => { topics.current = list; change({ topics: list }) }
  /** The order while one is being dragged. */
  const [order, setOrder] = useState<string[]>()
  const [dragging, setDragging] = useState<string>()
  const place = (id: string) => order ? order.indexOf(id) : 0
  const shown = order ? [...settings.topics].sort((a, b) => place(a.id) - place(b.id)) : settings.topics
  const over = (id: string) => {
    if (!dragging || dragging === id) return
    const ids = shown.map((t) => t.id), to = ids.indexOf(id)
    ids.splice(ids.indexOf(dragging), 1)
    ids.splice(to, 0, dragging)
    setOrder(ids)
  }
  const drop = () => {
    if (order) set([...topics.current].sort((a, b) => place(a.id) - place(b.id)))
    setOrder(undefined)
    setDragging(undefined)
  }
  return (
    <>
      <Section title="Weekly Journal Fields">
        {FIELD_IDS.map((f) => <Switch key={f} label={FIELDS[f]} on={!settings.excludedFields.includes(f)} set={(on) => change({ excludedFields: included(settings.excludedFields, f, !on) })} />)}
      </Section>
      <Section title="Skipped papers in “This week”">
        <div className="row">
          <div className="segmented" role="group" aria-label="Skipped papers">
            {([['dim', 'Show dimmed'], ['hide', 'Hide']] as const).map(([id, title]) => <button key={id} aria-pressed={settings.filteredDisplay === id} onClick={() => change({ filteredDisplay: id })}>{title}</button>)}
          </div>
        </div>
      </Section>
      <Section title="Topics" footer="Comma-separated. End a word with * to match any ending.">
        <div className="row topics-head" aria-hidden>
          <span>Filter name</span><span>Keywords to filter</span>
          <span className="sources">{['PubMed-All', 'PubMed-Select', 'bioRxiv', 'medRxiv', 'arXiv'].map((s) => <span key={s}>{s}</span>)}</span>
        </div>
        {shown.map((t) => (
          <Topic key={t.id} topic={t} settings={settings} dragging={dragging === t.id} drag={() => setDragging(t.id)} over={() => over(t.id)} drop={drop}
            edit={(edits) => set(topics.current.map((o) => o.id === t.id ? { ...o, ...edits } : o))}
            remove={() => set(topics.current.filter((o) => o.id !== t.id))} />
        ))}
        <div className="row"><button className="button" id="add-topic" onClick={() => set([...topics.current, { id: newId(), name: 'New topic', keywords: '' }])}>Add topic</button></div>
      </Section>
    </>
  )
}

function Topic({ topic, settings, dragging, drag, over, drop, edit, remove }: {
  topic: TopicGroup; settings: Settings; dragging: boolean; drag: () => void; over: () => void; drop: () => void; edit: (edits: Partial<TopicGroup>) => void; remove: () => void
}) {
  const name = useDraft(topic.name, (value) => edit({ name: value.trim() || topic.name }))
  const keywords = useDraft(topic.keywords, (value) => edit({ keywords: value }))
  const pubmed = topic.includePubMed !== false, select = topic.restrictPubMed !== false
  /** Either or: ticking one unticks the other. */
  const setPubMed = (on: boolean, restrictPubMed: boolean) => edit(on ? { includePubMed: true, restrictPubMed } : { includePubMed: false })
  const box = (label: string, title: string, on: boolean, set: (on: boolean) => void) => <span><input type="checkbox" aria-label={label} title={title} checked={on} onChange={(e) => set(e.target.checked)} /></span>
  const oneLine = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLElement).blur() } }
  return (
    <div className={dragging ? 'row topic dragging' : 'row topic'} role="group" aria-label={topic.name} onDragEnter={over} onDragOver={(e) => e.preventDefault()} onDrop={(e) => e.preventDefault()}>
      <span className="handle" title="Drag to reorder" draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-weeklypapers-topic', topic.id); drag() }} onDragEnd={drop}><Icon name="handle" /></span>
      <div className="topic-box">
        <div className="topic-fields">
          <textarea className="plain-text" rows={1} aria-label="Filter name" placeholder="Filter name" onKeyDown={oneLine} {...name} />
          <textarea className="plain-text" rows={1} aria-label={`Keywords for ${topic.name}`} placeholder="e.g. mitochondri*, mtDNA" onKeyDown={oneLine} {...keywords} />
          <span className="sources">
            {box('PubMed-All', `PubMed-All: every journal (the newest ${ALL_JOURNALS_LIMIT} a week, last week)`, pubmed && !select, (on) => setPubMed(on, false))}
            {box('PubMed-Select', 'PubMed-Select: only the journals ticked in the PubMed tab (last week)', pubmed && select, (on) => setPubMed(on, true))}
            {box('bioRxiv', 'bioRxiv: also find this topic’s preprints there (last week)', topic.includeBioRxiv !== false, (includeBioRxiv) => edit({ includeBioRxiv }))}
            {box('medRxiv', 'medRxiv: also find this topic’s preprints there (last week)', topic.includeMedRxiv !== false, (includeMedRxiv) => edit({ includeMedRxiv }))}
            {box('arXiv', 'arXiv: also find this topic’s preprints there (last week)', topic.includeArXiv !== false, (includeArXiv) => edit({ includeArXiv }))}
          </span>
        </div>
        <TopicTest topic={{ ...topic, keywords: keywords.value }} settings={settings} />
      </div>
      <Bare icon="minusCircle" title="Remove this filter" onClick={remove} />
    </div>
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
    for (const source of sources) void weekly.countTopic(source, topic).then((n) => { if (run.current === mine) setCounts((c) => ({ ...c, [source]: n ?? null })) })
  }
  const n = (source: TopicCount) => { const count = shown?.[source]; return count === undefined ? '…' : count === null ? '—' : count.toLocaleString() }
  const select = shown?.pubmedSelect, all = shown?.pubmedAll
  const tooMany = pubmed && topic.restrictPubMed === false && typeof all === 'number' && all > ALL_JOURNALS_LIMIT
  const rare = pubmed && topic.restrictPubMed !== false && typeof all === 'number' && typeof select === 'number' && select <= 3 && all > select && all <= ALL_JOURNALS_LIMIT
  const testing = shown !== undefined && sources.some((s) => shown[s] === undefined)
  return (
    <>
      <button className="button small" title="Count last week’s papers for these keywords in each source" disabled={testing || !sources.length || !termsOf(topic).length} onClick={test}>Test</button>
      {shown && <div className="caption" role="status">Last week: {[...(pubmed ? [`PubMed ${n('pubmedSelect')} in select journals, ${n('pubmedAll')} in all`] : []), ...preprints.map((s) => `${JOURNALS[s].name} ${n(s)}`)].join(' · ')}</div>}
      {tooMany && <Note icon="warning" className="caption orange">Over {ALL_JOURNALS_LIMIT} PubMed papers a week; only the newest {ALL_JOURNALS_LIMIT} are kept. Try PubMed-Select.</Note>}
      {rare && <Note icon="bulb" className="caption">Rare in your select journals. Use PubMed-All to get all {all}.</Note>}
    </>
  )
}

// MARK: Downloads

function Downloads({ view, show }: { view: View; show: (tab: SettingsTab) => void }) {
  const { settings, signedIn, folder, fullIssues } = view
  const known = Object.values(PROXIES).flat()
  const [other, setOther] = useState(false)
  const listed = known.find((p) => p.prefix === settings.proxyPrefix)?.name
  const university = other || (settings.proxyPrefix && !listed) ? 'other' : listed ?? ''
  const usable = folder && !folder.missing
  const signIn = async () => {
    if (!settings.proxyPrefix.trim()) return weekly.signIn('institution')
    const chosen = await window.api.menu(['Library proxy', 'Find my institution'])
    if (chosen !== undefined) await weekly.signIn(chosen === 0 ? 'library' : 'institution')
  }
  return (
    <>
      <Section title="Browser button">
        <Row label="Save papers from your browser in one click."><button className="button" title="Shows how to add the button to your browser" onClick={() => show('browser')}>Set Up…</button></Row>
        <div className="row"><button className="button" title="For pasting as a bookmark’s address by hand (Edit Address)" onClick={() => window.api.copyBookmark()}>Copy Bookmark Address</button></div>
      </Section>
      <Section title="Automatic downloads">
        <Row label="Fetch into tmp"><Radios label="Fetch into tmp" options={{ openAccess: 'Open-access papers automatically', none: 'Only papers I open or save' }} value={settings.downloadLevel} set={(downloadLevel) => change({ downloadLevel })} /></Row>
        <WhichPapers title="Which papers" selection={settings.downloadSelection} topics={settings.topics} choose={(downloadSelection) => change({ downloadSelection })} />
      </Section>
      <Section title="Folder">
        <Row label="Save to"><span className="value one path" title={folder?.path}>{folder ? `${folder.path}${folder.missing ? ' (can’t be found)' : ''}` : 'Not chosen yet'}</span></Row>
        <div className="row">
          <button className="button" id="choose-folder" onClick={() => window.api.run('folder')}>Choose…</button>
          <span className="form-spring" />
          <button className="button" disabled={!usable} onClick={() => window.api.showFolder('Papers')}>Show Papers</button>
          <button className="button" disabled={!usable} onClick={() => window.api.showFolder('Collections')}>Show Collections</button>
          <button className="button" title="PDFs fetched for reading. They’re kept inside the app for 30 days." onClick={() => window.api.showFolder('fetched')}>Show tmp</button>
        </div>
      </Section>
      {fullIssues && <Section title="Full issue">
        {!fullIssues.bundles.length && <div className="row"><span className="value">No full issues saved.</span></div>}
        {fullIssues.bundles.map((b) => <Row key={b.name + b.until} label={b.name}><span className="value">{b.pdfs} PDFs · {sizeText(b.bytes)} · deleted {new Date(b.until).toLocaleDateString(undefined, { dateStyle: 'medium' })}</span></Row>)}
        {fullIssues.watching ? <Row label={`Watching Downloads until ${new Date(fullIssues.watching).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}…`}><button className="button" onClick={() => weekly.stopFullIssue()}>Stop</button></Row>
          : fullIssues.problem && <div className="row"><Note icon="warning" className="orange">{fullIssues.problem}</Note></div>}
        <div className="row">
          <button className="button" onClick={() => weekly.getFullIssue()}>Get this Cell issue…</button>
          <button className="button" onClick={() => weekly.showFullIssues()}>Show folder</button>
          <span className="form-spring" />
          <button className="button" disabled={!fullIssues.bundles.length} onClick={() => weekly.deleteFullIssues()}>Delete now</button>
        </div>
      </Section>}
      <Section title="Library access">
        <Row label="University">
          <Popup label="University" id="university" value={university} set={(name) => { setOther(name === 'other'); change({ proxyPrefix: known.find((p) => p.name === name)?.prefix ?? '' }) }}>
            <option value="">None</option>
            {Object.entries(PROXIES).map(([country, list]) => <optgroup key={country} label={country}>{list.map((p) => <option key={p.name}>{p.name}</option>)}</optgroup>)}
            <option value="other">Other (enter the prefix below)</option>
          </Popup>
        </Row>
        <ProxyPrefix key={settings.proxyPrefix} prefix={settings.proxyPrefix} />
        <div className="row">
          <button className="button" onClick={() => void signIn()}>Sign in to your library…</button>
          <span className="form-spring" />
          {signedIn && <button className="button" onClick={() => weekly.forgetSignIn()}>Forget school session</button>}
        </div>
        <div className="row"><Note icon={signedIn ? 'shield' : 'personKey'} className="caption">{signedIn ? `Signed in (${ago(signedIn)})` : 'Not signed in'}</Note></div>
      </Section>
    </>
  )
}

function ProxyPrefix({ prefix }: { prefix: string }) {
  const draft = useDraft(prefix, (value) => change({ proxyPrefix: value.trim() }))
  return <label className="row stack">Proxy prefix<input className="field" id="proxy-prefix" spellCheck={false} placeholder="https://login.ezproxy.yourschool.edu/login?url=" {...draft} /></label>
}

/** "Everything this week", or any combination of topics. */
function WhichPapers({ title, selection, topics, choose }: { title: string; selection: PaperSelection; topics: TopicGroup[]; choose: (selection: PaperSelection) => void }) {
  const set = (edits: Partial<PaperSelection>) => choose({ ...selection, ...edits })
  return (
    <div className="row stack" role="group" aria-label={title}>
      <span>{title}</span>
      <Check label="Everything this week (after field filters)" on={selection.allThisWeek} set={(allThisWeek) => set({ allThisWeek })} />
      {!selection.allThisWeek && <>
        {!topics.length && <span className="caption indent">Add topics in the Filters tab first.</span>}
        <div className="indent"><Check label="People you follow" on={selection.people === true} set={(people) => set({ people })} /></div>
        {topics.map((t) => <div className="indent" key={t.id}><Check label={t.name} on={selection.topicIDs.includes(t.id)} set={(on) => set({ topicIDs: included(selection.topicIDs, t.id, on) })} /></div>)}
        {!selection.people && !topics.some((t) => selection.topicIDs.includes(t.id)) && <span className="caption indent orange">Tick People or a topic.</span>}
      </>}
    </div>
  )
}

// MARK: PubMed

function PubMed({ settings }: { settings: Settings }) {
  const [name, setName] = useState('')
  const [open, setOpen] = useState<string[]>([])
  const { customPubmedJournals: custom, pubmedJournalsOff: off } = settings
  const add = () => {
    const journal = name.trim().replaceAll('"', '')
    if (!journal || activePubMedJournals(settings).includes(journal)) return
    change({ customPubmedJournals: [...custom, journal] })
    setName('')
  }
  return (
    <Section title={`Select PubMed Journals (${activePubMedJournals(settings).length} on)`} footer={settings.pubmedEnabled ? 'PubMed abbreviations, e.g. “Mol Metab”.' : 'PubMed is off (Data).'}>
      {PUBMED_GROUPS.map((g) => [
        <button className="row group-row" key={g.name} aria-expanded={open.includes(g.name)} onClick={() => setOpen(included(open, g.name, !open.includes(g.name)))}>
          <Icon name="chevron" /><span className="form-label">{g.name}</span><span className="value">{g.journals.filter((j) => !off.includes(j)).length} of {g.journals.length}</span>
        </button>,
        open.includes(g.name) && <div className="row group-journals" key={`${g.name}-journals`}>
          <div className="checks">{g.journals.map((j) => <Check key={j} label={j} on={!off.includes(j)} set={(on) => change({ pubmedJournalsOff: included(off, j, !on) })} />)}</div>
        </div>,
      ])}
      {custom.map((j) => <Row key={j} label={j}><Bare icon="minusCircle" title={`Remove ${j}`} onClick={() => change({ customPubmedJournals: custom.filter((c) => c !== j) })} /></Row>)}
      <form className="row" onSubmit={(e) => { e.preventDefault(); add() }}>
        <input className="field" aria-label="Add a journal" placeholder="PubMed abbreviation, e.g. Mol Metab" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="button" disabled={!name.trim()}>Add</button>
      </form>
    </Section>
  )
}

// MARK: Email

function Email({ settings }: { settings: Settings }) {
  const subject = useDraft(settings.emailSubject, (emailSubject) => change({ emailSubject }))
  const body = useDraft(settings.emailBody, (emailBody) => change({ emailBody }))
  const [preview, setPreview] = useState<{ subject: string; body: string }>()
  useEffect(() => {
    let latest = true
    void weekly.previewEmail({ emailSubject: subject.value, emailBody: body.value }).then((p) => { if (latest) setPreview(p) })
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
    <div className="row"><Popup insert label={label} value="" set={add}>
      <option value="" hidden>Insert Field</option>
      {EMAIL_FIELDS.map((f) => <option key={f} value={f.toLowerCase()}>{f[0].toUpperCase() + f.slice(1)}</option>)}
    </Popup></div>
  )
  return (
    <>
      <Section title="Subject">
        <div className="row"><textarea className="plain-text" rows={1} id="email-subject" aria-label="Subject" placeholder={DEFAULT_SUBJECT} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} {...subject} /></div>
        {insert('Insert a field in the subject', (f) => setBoth(withField(subject.value, f, ' '), body.value))}
      </Section>
      <Section title="Body">
        <div className="row"><textarea className="plain-text" id="email-body" aria-label="Body" {...body} /></div>
        {insert('Insert a field in the body', (f) => setBoth(subject.value, withField(body.value, f, '\n')))}
      </Section>
      <Section title="Preview">
        {preview ? <>
          <div className="row form-top"><span className="form-label">Subject</span><span className="value">{preview.subject}</span></div>
          <div className="row form-top"><span className="form-label">Body</span><span className="value" id="email-preview" style={{ whiteSpace: 'pre-wrap', maxHeight: 192, overflow: 'hidden' }}>{preview.body}</span></div>
        </> : <div className="row"><span className="value">A preview appears once this week’s papers have loaded.</span></div>}
      </Section>
      <Section><div className="row"><button className="button" disabled={subject.value === DEFAULT_SUBJECT && body.value === DEFAULT_BODY} onClick={() => setBoth(DEFAULT_SUBJECT, DEFAULT_BODY)}>Restore Defaults</button></div></Section>
    </>
  )
}

// MARK: Widget

function Widget({ view: { settings, widgets } }: { view: View }) {
  const journals = ISSUE_JOURNALS.filter((j) => settings.enabledJournals.includes(j))
  return (
    <>
      <Section title="Widget">
        <div className="row stack">
          <span>News from</span>
          {!journals.length && <span className="caption indent">Tick journals in the Data tab first.</span>}
          {journals.map((j) => <Switch key={j} className="indent" label={JOURNALS[j].name} on={settings.widgetJournals.includes(j)} set={(on) => change({ widgetJournals: included(settings.widgetJournals, j, on) })} />)}
          <span className="caption">Shows each issue’s news and other non-research pages, unfiltered.</span>
        </div>
        <WhichPapers title="Show papers from" selection={settings.widgetSelection} topics={settings.topics} choose={(widgetSelection) => change({ widgetSelection })} />
        <Row label="Change paper every">
          <Popup label="Change paper every" id="rotation" value={settings.rotationMinutes} set={(m) => change({ rotationMinutes: Number(m) })}>
            <option value={15}>15 minutes</option><option value={30}>30 minutes</option><option value={60}>Hour</option><option value={120}>2 hours</option>
          </Popup>
        </Row>
      </Section>
      <Section title="Summaries">
        <Row label="Summary"><Radios label="Summary" options={{ nature: 'Publisher’s abstract', ai: 'Apple Intelligence summary' }} value={settings.summarySource} set={(summarySource) => change({ summarySource })} /></Row>
        {settings.summarySource === 'ai' && <div className="row">{widgets?.noSummaries ? <Note icon="warning" className="orange">{widgets.noSummaries}</Note>
          : widgets?.summarizing ? <span className="value" role="status">Writing summaries…</span> : <button className="button" onClick={() => weekly.rewriteSummaries()}>Rewrite AI summaries</button>}</div>}
        <div className="row"><span className="caption">AI summaries (✦) can get details wrong.</span></div>
      </Section>
    </>
  )
}

// MARK: Appearance

const TITLE_FONTS: Record<TitleFont, string> = {
  newYork: 'New York — Apple’s serif; medium weight', charter: 'Charter — sturdy and very readable on screen', iowan: 'Iowan Old Style — warm, book-like',
  georgia: 'Georgia — classic screen serif', baskerville: 'Baskerville — elegant, more traditional',
}

function Appearance({ settings }: { settings: Settings }) {
  return (
    <>
      <Section title="Light or dark">
        <div className="row">
          <div className="segmented" role="group" aria-label="Light or dark">
            {([['light', 'Light'], ['dark', 'Dark'], ['system', 'Match system']] as const).map(([id, title]) => <button key={id} aria-pressed={settings.appearance === id} onClick={() => change({ appearance: id })}>{title}</button>)}
          </div>
        </div>
      </Section>
      <Section title="Paper titles">
        <div className="row stack">
          <span>Title font</span>
          <div className="fonts" role="radiogroup" aria-label="Title font">
            {(Object.keys(TITLE_FONTS) as TitleFont[]).map((font) => (
              <label key={font}>
                <input type="radio" name="title-font" checked={settings.titleFont === font} onChange={() => change({ titleFont: font })} />
                <span><b data-title-font={font}>Mitochondrial ATP promotes T cell differentiation</b><span className="caption">{TITLE_FONTS[font]}</span></span>
              </label>
            ))}
          </div>
        </div>
      </Section>
    </>
  )
}

// MARK: Sync

function Sync({ view: { folder, sync }, guide }: { view: View; guide: () => void }) {
  if (!sync) return null
  const device = mac ? 'Mac' : 'computer'
  return (
    <>
      <Section><Switch label={`Sync this ${device} through my folder`} on={sync.on} set={(on) => void weekly.turnSync(on)} disabled={!folder} /></Section>
      <Section title="Folder">
        <Row label="Folder"><span className="value one path" title={folder?.path}>{folder?.path ?? 'Not chosen yet'}</span></Row>
        <div className="row">{!folder ? <span className="caption">Choose a folder in Downloads first.</span>
          : sync.service ? <Note icon="saved" className="green">In {sync.service}</Note>
          : <Note icon="warning" className="caption orange"><span style={{ color: 'var(--text)' }}>Not in a cloud folder.</span></Note>}</div>
      </Section>
      {sync.on && <Section title="Devices">
        <Row label={`This ${device}`}><span className="value">{sync.name}</span></Row>
        {!sync.peers.length && <div className="row"><span className="caption">No other device yet.</span></div>}
        {sync.peers.map((p) => (
          <Row key={p.id} label={p.name}>
            <span className="value">{p.updated ? `changed ${ago(p.updated)}` : 'joined'}</span>
            <button className="button small" title="Remove this device’s sync file. What it shared stays." onClick={() => weekly.forgetDevice(p.id)}>Forget</button>
          </Row>
        ))}
        {sync.last && <div className="row"><span className="caption">Last checked {new Date(sync.last).toLocaleTimeString([], { timeStyle: 'short' })}</span></div>}
        {sync.problem && <div className="row"><Note icon="warning" className="caption orange">{sync.problem}</Note></div>}
      </Section>}
      <Section><div className="row"><button className="button" onClick={guide}>Open the Sync Guide</button></div></Section>
    </>
  )
}

// MARK: Guide

/** **bold** and *italic*; \* is a plain star. */
const rich = (text: string) => text.split(/(\*\*.+?\*\*|(?<!\\)\*(?:\\\*|[^*])+\*)/).map((part, i) => {
  const plain = (s: string) => s.replaceAll('\\*', '*')
  return part.startsWith('**') ? <b key={i}>{plain(part.slice(2, -2))}</b> : part.length > 2 && part.startsWith('*') ? <i key={i}>{plain(part.slice(1, -1))}</i> : plain(part)
})

function Guide({ topic, choose }: { topic: string; choose: (id: string) => void }) {
  const shown = GUIDE.find((t) => t.id === topic) ?? GUIDE[0]
  return (
    <div id="guide" role="tabpanel">
      <nav aria-label="Guide">{GUIDE.map((t) => <button key={t.id} aria-current={t === shown ? 'page' : undefined} title={t.title} onClick={() => choose(t.id)}><Icon name={t.icon} /><span>{t.title}</span></button>)}</nav>
      <article key={shown.id}>
        <h2><Icon name={shown.icon} />{shown.title}</h2>
        <p>{rich(shown.intro)}</p>
        {shown.sections.map((s) => <section key={s.heading}><h3>{s.heading}</h3><ul>{s.points.map((p) => <li key={p}>{rich(p)}</li>)}</ul></section>)}
      </article>
    </div>
  )
}

// MARK: Only in this app

function Browser() {
  const [links, setLinks] = useState({ can: false, on: false })
  const [problem, setProblem] = useState(false)
  const look = () => window.api.browser.links().then(setLinks)
  useEffect(() => { void look() }, [])
  return (
    <>
      <Section title="Links from your browser" footer={!links.can ? 'Only the installed app can do this.' : problem ? 'The system didn’t allow the change.' : 'The browser button needs this.'}>
        <Switch label="Open papers sent from the browser in this app" on={links.on} disabled={!links.can} set={(on) => { void window.api.browser.takeLinks(on).then((worked) => { setProblem(!worked); return look() }) }} />
      </Section>
      <Section title="Button for Chrome, Edge, Brave and others like them" footer="The first time, the browser asks whether it may open Weekly Papers. Only the page’s address, title and paper ids are read, when you click, and they go only to this app.">
        <div className="row"><span>1. In the browser, go to <b>chrome://extensions</b> and turn on <b>Developer mode</b>.</span></div>
        <div className="row"><span className="form-label">2. Drag the <b>extension</b> folder onto that page.</span><button className="button" onClick={() => window.api.browser.showExtension()}>Show the Folder</button></div>
        <div className="row"><span>3. Click the puzzle piece in the browser’s toolbar and pin <b>Add to Weekly Papers</b>.</span></div>
      </Section>
    </>
  )
}

function Backup({ view: { folder, backup } }: { view: View }) {
  const [items, setItems] = useState<BackupItem[]>([])
  const [chosen, setChosen] = useState('')
  const last = backup?.last
  useEffect(() => { void weekly.backups().then(setItems) }, [last, folder?.path])
  // The newest one here is what the app has now.
  const earlier = items.filter((b) => !(b.here && b.id.endsWith('/latest.json')))
  const id = earlier.some((b) => b.id === chosen) ? chosen : ''
  return (
    <Section title="Backup" footer="Collections, labels, the reading list, Come back later, Dismissed and settings are backed up in your folder after every change, with a copy for each of the last seven days that had changes. Your API key and library sign-in aren’t.">
      <Row label="Last backed up"><span className="value">{!folder ? 'Choose a folder in Downloads first' : last ? new Date(last).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Not yet'}</span></Row>
      {backup?.problem && <div className="row"><Note icon="warning" className="orange">{backup.problem}</Note></div>}
      <Row label="Go back to">
        <Popup label="Earlier backups" id="backup" value={id} set={setChosen}>
          <option value="" disabled>{earlier.length ? 'Choose a backup' : 'No earlier backups'}</option>
          {earlier.map((b) => <option key={b.id} value={b.id}>{new Date(b.savedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · {b.papers} {b.papers === 1 ? 'paper' : 'papers'}{b.here ? '' : ` · ${b.name}`}</option>)}
        </Popup>
        <button className="button" disabled={!id} onClick={() => void weekly.restoreBackup(id)}>Restore…</button>
      </Row>
    </Section>
  )
}
