// Ported from App/UpdateSchedule.swift: when each source is checked. Times are local.
import { ISSUE_JOURNALS, JOURNALS, type JournalID } from './journals'

/** Sunday = 1 … Saturday = 7, hour 0–23. */
export interface Slot { weekday: number; hour: number }
export type Schedules = Record<string, Slot[]>
/** Days from and to, both included. */
export interface DateWindow { from: Date; to: Date }
/** When each source last worked and was last tried and failed, in ms. */
export interface FetchLog { fetched: Record<string, number>; attempted: Record<string, number> }

const HOUR = 3_600_000

/** The preprint servers follow PubMed: all of them search the same "last week". */
const scheduleKey = (source: string) => ['biorxiv', 'medrxiv', 'arxiv'].includes(source) ? 'pubmed' : source

export function defaultSlots(source: string): Slot[] {
  const slots = (...pairs: [number, number][]) => pairs.map(([weekday, hour]) => ({ weekday, hour }))
  if (source === 'nature' || source === 'cell') return slots([4, 12], [4, 18])
  if (source === 'science') return slots([5, 12], [5, 18])
  const id = source as JournalID
  return ISSUE_JOURNALS.includes(id) && JOURNALS[id].weekly ? slots([4, 18], [1, 9]) : slots([1, 9])
}

/** "Wed 12:00, Wed 18:00" */
export const describeSlots = (slots: Slot[]) => slots.map((s) => `${weekdayName(s.weekday, 'short')} ${clock(s.hour)}`).join(', ')
/** 4 January 2026 was a Sunday. */
export const weekdayName = (weekday: number, length: 'short' | 'long') => new Date(2026, 0, 3 + weekday).toLocaleDateString(undefined, { weekday: length })
export const clock = (hour: number) => `${String(hour).padStart(2, '0')}:00`

/** With new times for a source. The usual ones aren't kept, as on the Mac. */
export function withSlots(custom: Schedules, source: string, slots?: Slot[]): Schedules {
  const { [source]: _, ...others } = custom
  return slots?.length && describeSlots(slots) !== describeSlots(defaultSlots(source)) ? { ...others, [source]: slots } : others
}

export function slotsFor(source: string, custom: Schedules = {}): Slot[] {
  const own = custom[scheduleKey(source)]
  return own?.length ? own : defaultSlots(scheduleKey(source))
}

/** The most recent slot at or before now. */
export function lastSlot(source: string, now: Date, custom?: Schedules): Date {
  const slots = slotsFor(source, custom)
  let best = new Date(0)
  for (let back = 0; back <= 7; back++) {
    const day = addDays(now, -back)
    for (const { weekday, hour } of slots) {
      if (weekday !== day.getDay() + 1) continue
      const time = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour)
      if (time <= now && time > best) best = time
    }
  }
  return best
}

/** A slot has passed since the last success, and nothing failed in the last hour. */
export function isDue(source: string, log: FetchLog, now: Date, custom?: Schedules): boolean {
  const slot = lastSlot(source, now, custom).getTime()
  if ((log.fetched[source] ?? 0) >= slot) return false
  const tried = log.attempted[source]
  return !(tried !== undefined && tried >= slot && now.getTime() - tried < HOUR)
}

/** The seven days (Sunday to Saturday) before the latest PubMed slot. */
export function lastWeek(now: Date, custom?: Schedules): DateWindow {
  const sunday = lastSlot('pubmed', now, custom)
  return { from: addDays(sunday, -7), to: addDays(sunday, -1) }
}

/** Midnight, some days away. */
export const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)

export const isoDay = (date: Date, separator = '-') =>
  [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join(separator)
