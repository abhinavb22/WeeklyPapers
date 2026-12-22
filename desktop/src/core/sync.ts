// Keeping several computers the same through the user's folder. Ported from App/SyncMerge.swift and the snapshot parts of
// App/FolderSync.swift; the files are shared with those apps, so the format and every rule here must match theirs.
//
// State is flattened into keys, each with a value and when and where it last changed; the newest wins, and a deletion is a
// value too. A Mac may know keys or values this app doesn't. Those are passed on as they are: taking their absence here for a
// deletion would remove them from the Macs.
import { collectionFinder, sortedLabels, type Collection, type ReadingItem } from './collection'
import { FORMATS } from './citations'
import { JOURNALS } from './journals'
import { CONTENT_TYPES, FIELD_IDS, type Paper } from './papers'
import { PEOPLE_RANGES } from './people'
import { defaultSettings, type Settings, type TitleFont } from './settings'
import type { Triage } from './weekly'

/** v is missing for a deletion. t: seconds since 1970, or one of the times below. d: the device, which breaks ties. */
export interface Entry { v?: string; t: number; d: string }
export type Table = Map<string, Entry>

/** <folder>/.weeklypapers/sync/<device>.json. Each device writes only its own. */
export interface DeviceFile { format: number; device: string; name: string; updated: number; entries: Record<string, Entry> }

/** For what a device had before it synced. A device that joins others gives way to them; a Mac that starts uses 0, and wins over this app. */
export const JOINING = -1, STARTING = -0.5

export interface State { collection: Collection; reading: ReadingItem[]; triage: Triage; settings: Settings }

// MARK: Merging

export const wins = (a: Entry, over: Entry) => a.t !== over.t ? a.t > over.t : a.d > over.d

export function merge(base: Table, others: Table[]): Table {
  const out = new Map(base)
  for (const table of others) for (const [key, entry] of table) {
    const current = out.get(key)
    if (!current || wins(entry, current)) out.set(key, entry)
  }
  return out
}

/** Keys whose value differs. */
export function valueChanges(from: Table, to: Table): Set<string> {
  const keys = new Set<string>()
  for (const [key, { v }] of to) if (!same(from.get(key)?.v, v)) keys.add(key)
  for (const [key, { v }] of from) if (v !== undefined && !to.has(key)) keys.add(key)
  return keys
}

/** Swift writes a Set in another order every time, so lists of plain values in settings compare in any order. */
export function same(a: string | undefined, b: string | undefined): boolean {
  if (a === b) return true
  if (!a?.startsWith('j:') || !b?.startsWith('j:')) return false
  const x = parsed(a.slice(2)), y = parsed(b.slice(2))
  return x !== undefined && y !== undefined && spelled(unordered(x)) === spelled(unordered(y))
}

function unordered(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value.map(unordered)
    if (items.every((i) => typeof i === 'string')) return items.sort()
    return items.every((i) => typeof i === 'number') ? items.sort((a, b) => a - b) : items
  }
  return isObject(value) ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unordered(v)])) : value
}

/** Also equal when only the JSON's spelling differs, so another app's isn't taken for a change here. */
const alike = (a: string, b: string) => {
  if (same(a, b)) return true
  if (!a.startsWith('{') || !b.startsWith('{')) return false
  const x = parsed(a), y = parsed(b)
  return x !== undefined && y !== undefined && spelled(x) === spelled(y)
}

/**
 * Records this device's state: what's new or changed gets the time, what's gone becomes a deletion. What this app can't read is
 * left alone, and so are the kinds of key it lost its own file for.
 */
export function stamp(local: Map<string, string>, table: Table, time: number, device: string, lost: ReadonlySet<string> = new Set()): boolean {
  let changed = false
  const set = (key: string, v: string | undefined, old: Entry | undefined) => {
    // Another computer's clock may be ahead. What was changed here had its value in view, so it's newer.
    table.set(key, { ...(v !== undefined && { v }), t: time > 0 && old ? Math.max(time, old.t + 0.001) : time, d: device })
    changed = true
  }
  const ours = (key: string, entry: Entry | undefined) => !lost.has(kindOf(key)) && (entry?.v === undefined || understands(key, entry.v))
  for (const [key, v] of local) {
    const old = table.get(key)
    if (ours(key, old) && (old?.v === undefined || !alike(old.v, v))) set(key, v, old)
  }
  for (const [key, entry] of table) if (entry.v !== undefined && !local.has(key) && ours(key, entry)) set(key, undefined, entry)
  return changed
}

// MARK: JSON

/** As Swift's JSONEncoder does with sorted keys. The Macs compare papers as text, so any other spelling would come back as a change. */
export function spelled(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(spelled).join(',')}]`
  if (isObject(value)) {
    return `{${Object.entries(value).filter(([, v]) => v !== undefined && v !== null).sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => `${spelled(k)}:${spelled(v)}`).join(',')}}`
  }
  return JSON.stringify(value).replaceAll('/', '\\/')
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function parsed(text: string): unknown {
  try { return JSON.parse(text) } catch { return undefined }
}

/** A device's file, if it's whole. */
export function readDeviceFile(text: string): { file: DeviceFile; table: Table } | undefined {
  const file = parsed(text)
  if (!isObject(file) || typeof file.format !== 'number' || typeof file.device !== 'string' || typeof file.name !== 'string' || typeof file.updated !== 'number' || !isObject(file.entries)) return undefined
  const table: Table = new Map()
  for (const [key, e] of Object.entries(file.entries)) {
    if (!isObject(e) || typeof e.t !== 'number' || typeof e.d !== 'string' || !(e.v === undefined || e.v === null || typeof e.v === 'string')) return undefined
    table.set(key, { ...(typeof e.v === 'string' && { v: e.v }), t: e.t, d: e.d })
  }
  return { file: file as unknown as DeviceFile, table }
}

// MARK: Settings

const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === 'string')
const among = (known: object | readonly string[]) => {
  const names = new Set<string>(Array.isArray(known) ? known : Object.keys(known))
  return (value: unknown) => typeof value === 'string' && names.has(value)
}
const listOf = (is: (value: unknown) => boolean) => (value: unknown) => Array.isArray(value) && value.every(is)
const having = (...names: string[]) => (value: unknown) => isObject(value) && names.every((n) => typeof value[n] === 'string')
const is = (type: 'string' | 'boolean') => (value: unknown) => typeof value === type
const isSelection = (value: unknown) => isObject(value) && typeof value.allThisWeek === 'boolean' && isStrings(value.topicIDs)
const isSlot = (value: unknown) => isObject(value) && Number.isInteger(value.weekday) && Number.isInteger(value.hour)
const TITLE_FONTS: TitleFont[] = ['newYork', 'charter', 'iowan', 'georgia', 'baskerville']

/** The settings that are shared (AppBackup.defaultsKeys has these and the Mac's own), and what this app can make of a value. */
const SHARED = {
  enabledJournals: listOf(among(JOURNALS)), topics: listOf(having('id', 'name', 'keywords')), excludedFields: listOf(among(FIELD_IDS)),
  filteredDisplay: among(['dim', 'hide']), listTypes: listOf(among(CONTENT_TYPES)),
  pubmedEnabled: is('boolean'), biorxivEnabled: is('boolean'), medrxivEnabled: is('boolean'), arxivEnabled: is('boolean'),
  pubmedJournalsOff: isStrings, customPubmedJournals: isStrings,
  people: listOf(having('id', 'lastName', 'firstName', 'initials', 'affiliation')), peopleRange: among(PEOPLE_RANGES), peopleChosenJournalsOnly: is('boolean'), peopleOpenAlex: is('boolean'),
  typeOverrides: (value: unknown) => isObject(value) && Object.values(value).every(among(CONTENT_TYPES)),
  updateSchedules: (value: unknown) => isObject(value) && Object.values(value).every(listOf(isSlot)),
  downloadLevel: among(['openAccess', 'none']),
  downloadSelection: isSelection, widgetSelection: isSelection, summarySource: among(['nature', 'ai']),
  emailSubject: is('string'), emailBody: is('string'), titleFont: among(TITLE_FONTS), proxyPrefix: is('string'), citationFormat: among(FORMATS),
} satisfies Partial<Record<keyof Settings, (value: unknown) => boolean>>
type SharedKey = keyof typeof SHARED
export const SHARED_SETTINGS = Object.keys(SHARED) as SharedKey[]

const settingText = (value: unknown) => typeof value === 'string' ? `s:${value}` : typeof value === 'boolean' ? `b:${value}` : `j:${spelled(value)}`

function readSetting(key: string, text: string): unknown {
  if (!Object.hasOwn(SHARED, key)) return undefined
  const body = text.slice(2)
  const value = text.startsWith('j:') ? parsed(body) : text.startsWith('s:') ? body : text === 'b:true' || text === 'n:1' ? true : text === 'b:false' || text === 'n:0' ? false : undefined
  return SHARED[key as SharedKey](value) ? value : undefined
}

/** Never changed, so nothing to tell the others. The first topics get other ids on every computer. */
const isDefault = (key: SharedKey, value: unknown) => {
  const plain = (v: unknown) => JSON.stringify(v, (name, inner) => name === 'id' ? undefined : inner)
  return plain(value) === plain(defaultSettings()[key])
}

// MARK: This app's state as keys

/**
 * c|id a collected paper and when it was added, x|id taken out with ✕, l|label, m|label|id a label's paper, tl|id Come back later,
 * td|id Dismissed, tr|id brought back, r|id a reading list item and its place, s|name a setting.
 */
const kindOf = (key: string) => key.slice(0, key.indexOf('|'))
const restOf = (key: string) => key.slice(key.indexOf('|') + 1)

const isPaper = (value: unknown, id: string): value is Paper => isObject(value) && value.id === id && among(JOURNALS)(value.journal)
  && typeof value.title === 'string' && typeof value.date === 'string' && typeof value.isOpenAccess === 'boolean' && isStrings(value.authors)

/** What an entry holds; undefined when this app can't make sense of it. */
function read(key: string, v: string): unknown {
  const rest = restOf(key)
  switch (kindOf(key)) {
    case 'c': { const r = parsed(v); return isObject(r) && isPaper(r.paper, rest) && (r.added === undefined || typeof r.added === 'number') ? r : undefined }
    case 'x': return v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined
    case 'tl': { const p = parsed(v); return isPaper(p, rest) ? p : undefined }
    case 'l': case 'td': case 'tr': return rest || undefined
    case 'm': return rest.lastIndexOf('|') > 0 || undefined
    case 'r': {
      const r = parsed(v)
      return isObject(r) && typeof r.pos === 'number' && having('id', 'title', 'journal', 'date')(r.item) && isObject(r.item) && r.item.id === rest
        && typeof r.item.read === 'boolean' && typeof r.item.added === 'number' ? r : undefined
    }
    case 's': return readSetting(rest, v)
    default: return undefined
  }
}
const understands = (key: string, v: string) => read(key, v) !== undefined

/** table: so far. A setting nobody changed isn't in it, and stays out, unless every one is wanted. */
export function snapshot({ collection, reading, triage, settings }: State, table: Table, every = false): Map<string, string> {
  const out = new Map<string, string>()
  for (const paper of collection.papers) out.set(`c|${paper.id}`, spelled({ paper, added: collection.added[paper.id] }))
  // Swift writes this one as text: "5.0".
  for (const [id, date] of Object.entries(collection.removing)) out.set(`x|${id}`, Number.isInteger(date) ? `${date}.0` : String(date))
  for (const label of collection.labels) out.set(`l|${label}`, '1')
  for (const [label, ids] of Object.entries(collection.members)) for (const id of ids) out.set(`m|${label}|${id}`, '1')
  for (const paper of triage.later) out.set(`tl|${paper.id}`, spelled(paper))
  for (const id of triage.dismissed) out.set(`td|${id}`, '1')
  for (const id of triage.restored) out.set(`tr|${id}`, '1')
  // Labels are worked out from Collections.
  reading.forEach((item, pos) => out.set(`r|${item.id}`, spelled({ item: { ...item, labels: undefined }, pos })))
  // Other settings may go by the first topics' ids.
  const pickedTopics = settings.downloadSelection.topicIDs.length > 0 || settings.widgetSelection.topicIDs.length > 0
  for (const key of SHARED_SETTINGS) {
    if (every || table.get(`s|${key}`)?.v !== undefined || !isDefault(key, settings[key]) || (key === 'topics' && pickedTopics)) out.set(`s|${key}`, settingText(settings[key]))
  }
  return out
}

/** What a table says. Settings it doesn't mention, or that this app can't read, stay as they are. */
export function stateOf(table: Table, settings: Settings): State {
  const papers: Paper[] = [], labels: string[] = [], later: Paper[] = [], dismissed: string[] = [], restored: string[] = []
  const added = new Map<string, number>(), removing = new Map<string, number>(), members = new Map<string, string[]>()
  const reading: { item: ReadingItem; pos: number }[] = []
  const chosen: Partial<Record<SharedKey, unknown>> = {}
  for (const [key, { v }] of table) {
    const kind = kindOf(key), rest = restOf(key)
    if (v === undefined) {
      if (kind === 's' && Object.hasOwn(SHARED, rest)) chosen[rest as SharedKey] = defaultSettings()[rest as SharedKey]
      continue
    }
    const value = read(key, v)
    if (value === undefined) continue
    if (kind === 'c') {
      const record = value as { paper: Paper; added?: number }
      papers.push(record.paper)
      if (record.added !== undefined) added.set(rest, record.added)
    }
    else if (kind === 'x') removing.set(rest, value as number)
    else if (kind === 'l') labels.push(rest)
    else if (kind === 'm') {
      const label = rest.slice(0, rest.lastIndexOf('|'))
      members.set(label, [...members.get(label) ?? [], rest.slice(label.length + 1)])
    }
    else if (kind === 'tl') later.push(value as Paper)
    else if (kind === 'td') dismissed.push(rest)
    else if (kind === 'tr') restored.push(rest)
    else if (kind === 'r') reading.push(value as { item: ReadingItem; pos: number })
    else chosen[rest as SharedKey] = value
  }
  const items = reading.sort((a, b) => a.pos - b.pos || (a.item.id < b.item.id ? -1 : 1)).map((r) => r.item)
  return {
    collection: {
      papers, labels: sortedLabels(labels), members: Object.fromEntries([...members].map(([l, ids]) => [l, ids.sort()])),
      removing: Object.fromEntries(removing), added: Object.fromEntries(added),
    },
    reading: [...items.filter((i) => !i.read), ...items.filter((i) => i.read)],
    triage: { later, dismissed, restored },
    settings: { ...settings, ...chosen as Partial<Settings> },
  }
}

export const isCollection = (key: string) => ['c', 'x', 'l', 'm'].includes(kindOf(key))
export const isReading = (key: string) => kindOf(key) === 'r'
export const isTriage = (key: string) => ['tl', 'td', 'tr'].includes(kindOf(key))
export const isSetting = (key: string) => kindOf(key) === 's'

/** Only the settings that differ, as changing one may start a search. */
export function changedSettings(from: Settings, to: Settings): Partial<Settings> {
  return Object.fromEntries(SHARED_SETTINGS.filter((k) => !same(settingText(from[k]), settingText(to[k]))).map((k) => [k, to[k]]))
}

/** Before joining: papers the others have under another id go by theirs, so nothing is in Collections twice. A ✕ on a paper they keep is dropped. */
export function alignedWith(theirs: State, mine: State): Pick<State, 'collection' | 'reading'> {
  const find = collectionFinder(theirs.collection)
  const found = new Map(mine.collection.papers.flatMap((p) => { const id = find(p)?.id; return id ? [[p.id, id] as const] : [] }))
  const idOf = (id: string) => found.get(id) ?? id
  const { papers, labels, members, removing, added } = mine.collection
  const own = <T>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([id]) => !found.has(id)))
  const listed = new Set<string>()
  return {
    collection: {
      papers: papers.filter((p) => idOf(p.id) === p.id), labels,
      members: Object.fromEntries(Object.entries(members).map(([l, ids]) => [l, [...new Set(ids.map(idOf))].sort()])),
      removing: own(removing), added: Object.fromEntries(Object.entries(added).filter(([id]) => idOf(id) === id)),
    },
    reading: mine.reading.map((i) => ({ ...i, id: idOf(i.id) })).filter((i) => !listed.has(i.id) && listed.add(i.id)),
  }
}

/** The service whose folder this is in, going by its path. */
export function cloudService(path: string): string | undefined {
  const p = path.replaceAll('\\', '/')
  if (/\/Library\/Mobile Documents\/|\/iCloud ?Drive\//i.test(p)) return 'iCloud Drive'
  const provider = /\/Library\/CloudStorage\/([^/-]+)/.exec(p)?.[1]
  if (provider) return ({ googledrive: 'Google Drive', onedrive: 'OneDrive' } as Record<string, string>)[provider.toLowerCase()] ?? provider
  if (/\/dropbox( \([^/]*\))?\//i.test(p)) return 'Dropbox'
  if (/\/onedrive( - [^/]*)?\//i.test(p)) return 'OneDrive'
  if (/\/(my drive|google drive|googledrive)\//i.test(p)) return 'Google Drive'
  return /\/sync\/|syncthing/i.test(p) ? 'a sync folder' : undefined
}
