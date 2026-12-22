// A copy of what's only inside the app: Collections, labels, the reading list, Dismissed, Come back later and settings. PDFs, notes
// and citations are files in the folder already, and the API key and library sign-in are left out. It's written as the keys that sync
// uses, so reading it checks every value, and what another version wrote is skipped rather than trusted.
import { FORMATS } from './citations'
import { toSwiftDate } from './collection'
import { JOURNALS } from './journals'
import { defaultSettings, type Settings } from './settings'
import { snapshot, stateOf, type State } from './sync'
import { ROTATIONS } from './widgets'

/** savedAt: ms. own: settings that aren't shared between computers. */
export interface BackupFile { format: 1; name: string; savedAt: number; entries: Record<string, string>; own: Partial<Settings> }

const OWN = {
  defaultCitationStyle: (v: unknown) => typeof v === 'string' && Object.hasOwn(FORMATS, v),
  widgetJournals: (v: unknown) => Array.isArray(v) && v.every((j) => typeof j === 'string' && Object.hasOwn(JOURNALS, j)),
  rotationMinutes: (v: unknown) => typeof v === 'number' && Object.hasOwn(ROTATIONS, v),
} satisfies Partial<Record<keyof Settings, (v: unknown) => boolean>>
const OWN_KEYS = Object.keys(OWN) as (keyof typeof OWN)[]

/** Without the date, to tell whether anything changed. */
export function backupOf(state: State): Pick<BackupFile, 'entries' | 'own'> {
  return {
    entries: Object.fromEntries([...snapshot(state, new Map(), true)].sort(([a], [b]) => a < b ? -1 : 1)),
    own: Object.fromEntries(OWN_KEYS.map((k) => [k, state.settings[k]])),
  }
}

export function readBackup(text: string): BackupFile | undefined {
  try {
    const file = JSON.parse(text) as BackupFile
    const whole = file.format === 1 && typeof file.savedAt === 'number' && typeof file.name === 'string' && typeof file.entries === 'object' && file.entries !== null
      && Object.values(file.entries).every((v) => typeof v === 'string')
    return whole ? file : undefined
  } catch {
    return undefined
  }
}

/** Papers taken out with ✕ get their week again, as their PDFs would otherwise go to the Trash at once. */
export function stateFrom({ entries, own = {} }: BackupFile, now: number): State {
  const state = stateOf(new Map(Object.entries(entries).map(([k, v]) => [k, { v, t: 0, d: '' }])), defaultSettings())
  const kept = Object.fromEntries(OWN_KEYS.filter((k) => OWN[k](own[k])).map((k) => [k, own[k]]))
  const removing = Object.fromEntries(Object.keys(state.collection.removing).map((id) => [id, toSwiftDate(now)]))
  return { ...state, collection: { ...state.collection, removing }, settings: { ...state.settings, ...kept } }
}

export const papersIn = ({ entries }: Pick<BackupFile, 'entries'>) => Object.keys(entries).filter((k) => k.startsWith('c|')).length

/** "2026-12-22 140507", by the local clock. */
export function stamped(ms: number): string {
  const d = new Date(ms), two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`
}

const DAYS = 7
/** Dated copies to delete: all but those of the last seven days that have any. */
export function outdated(names: string[]): string[] {
  const kept = [...new Set(names.map((n) => n.slice(0, 10)))].sort().slice(-DAYS)
  return names.filter((n) => !kept.includes(n.slice(0, 10)))
}
