// Collections, labels and the reading list, as plain data. Ported from App/SavedLabels.swift and
// App/ReadingListModel.swift; the shapes are those of the Mac's collection.json and reading-list.json.
import { displayJournal, doiOf, pmidOf, type Paper } from './papers'

/** Dates are Swift's: seconds since 1 January 2001. */
export interface Collection {
  papers: Paper[]
  /** Every label, and every group above one: "AI", "AI:Biology", "AI:Biology:Boltz". */
  labels: string[]
  /** Label → paper ids. */
  members: Record<string, string[]>
  /** Taken out with ✕ → when; gone after a week. */
  removing: Record<string, number>
  added: Record<string, number>
}

export interface ReadingItem { id: string; title: string; journal: string; date: string; read: boolean; added: number; labels?: string[] }

export const emptyCollection = (): Collection => ({ papers: [], labels: [], members: {}, removing: {}, added: {} })

const EPOCH = Date.UTC(2001, 0, 1)
export const toSwiftDate = (ms: number) => (ms - EPOCH) / 1000
const WEEK = 7 * 86_400

/** The copy in Collections of this paper, by id, PMID or DOI. */
export function collectionFinder(collection: Collection): (p: Paper) => Paper | undefined {
  const byId = new Map(collection.papers.map((p) => [p.id, p]))
  const byPmid = new Map(collection.papers.flatMap((p) => { const pmid = pmidOf(p); return pmid ? [[pmid, p] as const] : [] }))
  const byDoi = new Map(collection.papers.flatMap((p) => { const doi = doiOf(p).toLowerCase(); return doi ? [[doi, p] as const] : [] }))
  return (p) => byId.get(p.id) ?? byPmid.get(pmidOf(p) ?? '') ?? byDoi.get(doiOf(p).toLowerCase())
}

/** Most recently added first. */
export function newestAdded({ papers, added }: Collection): Paper[] {
  return [...papers].sort((a, b) => (added[b.id] ?? -Infinity) - (added[a.id] ?? -Infinity) || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
}

export function addPaper(collection: Collection, paper: Paper, now: number): Collection {
  if (collectionFinder(collection)(paper)) return collection
  return { ...collection, papers: [...collection.papers, { ...paper, pmid: pmidOf(paper) }], added: { ...collection.added, [paper.id]: toSwiftDate(now) } }
}

const without = <T>(record: Record<string, T>, key: string) => Object.fromEntries(Object.entries(record).filter(([k]) => k !== key))

export function removePaper(collection: Collection, id: string): Collection {
  return {
    papers: collection.papers.filter((p) => p.id !== id),
    labels: collection.labels,
    members: Object.fromEntries(Object.entries(collection.members).map(([label, ids]) => [label, ids.filter((i) => i !== id)])),
    removing: without(collection.removing, id),
    added: without(collection.added, id),
  }
}

export function toggleRemoving(collection: Collection, id: string, now: number): Collection {
  const { removing } = collection
  return { ...collection, removing: id in removing ? without(removing, id) : { ...removing, [id]: toSwiftDate(now) } }
}

export const daysLeft = (since: number, now: number) => Math.max(0, Math.ceil((since + WEEK - toSwiftDate(now)) / 86_400))
export const expired = ({ removing }: Collection, now: number) => Object.keys(removing).filter((id) => removing[id] + WEEK < toSwiftDate(now))

/** Adds another collection's papers and labels. Where both have a paper, its labels are combined. */
export function mergeCollections(mine: Collection, theirs: Collection): Collection {
  const find = collectionFinder(mine)
  const same = new Map(theirs.papers.map((p) => [p.id, find(p)?.id ?? p.id]))
  const members = { ...mine.members }
  for (const [label, ids] of Object.entries(theirs.members)) {
    members[label] = [...new Set([...members[label] ?? [], ...ids.map((id) => same.get(id) ?? id)])].sort()
  }
  const fresh = theirs.papers.filter((p) => !find(p))
  return {
    papers: [...mine.papers, ...fresh],
    labels: sortedLabels([...mine.labels, ...theirs.labels]),
    members,
    removing: mine.removing,
    added: { ...Object.fromEntries(fresh.flatMap((p) => p.id in theirs.added ? [[p.id, theirs.added[p.id]]] : [])), ...mine.added },
  }
}

// MARK: Labels

export const labelParts = (label: string) => label.split(':').filter(Boolean)
export const isInside = (label: string, group: string) => label === group || label.startsWith(`${group}:`)

const order = new Intl.Collator(undefined, { numeric: true })

/** With the groups above them, each group before what's inside it. */
export function sortedLabels(labels: string[]): string[] {
  const all = new Set(labels.flatMap((l) => { const parts = labelParts(l); return parts.map((_, i) => parts.slice(0, i + 1).join(':')) }))
  return [...all].sort((a, b) => {
    const x = labelParts(a), y = labelParts(b)
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return order.compare(x[i], y[i]) || (x[i] < y[i] ? -1 : 1)
    return x.length - y.length
  })
}

/** Each part is also a folder name on the Mac. */
const cleanPath = (raw: string) => raw.split(':').map((p) => p.trim().replaceAll('/', '-').replace(/^\.+/, '').trim().slice(0, 60)).filter(Boolean)

/** The spelling already in use ("people:x" → "People:x"), or undefined if nothing usable was typed. */
export function labelName({ labels }: Collection, raw: string, except?: string): string | undefined {
  let name = ''
  for (const part of cleanPath(raw)) {
    const candidate = name ? `${name}:${part}` : part
    const known = labels.find((l) => l.toLowerCase() === candidate.toLowerCase() && !(except && isInside(l, except)))
    name = name ? `${name}:${known ? labelParts(known).at(-1) : part}` : known ?? part
  }
  return name || undefined
}

export const labelsOf = ({ labels, members }: Collection, id: string) => labels.filter((l) => members[l]?.includes(id))

/** Adds or takes off a label, making it if it's new. */
export function setLabel(collection: Collection, raw: string, id: string, on: boolean): Collection {
  const label = labelName(collection, raw)
  if (!label) return collection
  const others = (collection.members[label] ?? []).filter((i) => i !== id)
  return {
    ...collection,
    labels: on ? sortedLabels([...collection.labels, label]) : collection.labels,
    members: { ...collection.members, [label]: on ? [...others, id].sort() : others },
  }
}

/** Takes the label, and those inside it, off every paper. */
export function deleteLabel(collection: Collection, label: string): Collection {
  return {
    ...collection,
    labels: collection.labels.filter((l) => !isInside(l, label)),
    members: Object.fromEntries(Object.entries(collection.members).filter(([l]) => !isInside(l, label))),
  }
}

/** Renames or moves a label with everything inside it; onto an existing label, the two are merged. */
export function renameLabel(collection: Collection, old: string, raw: string): Collection {
  const name = labelName(collection, raw, old)
  if (!name || name === old || !collection.labels.includes(old)) return collection
  const caseOnly = name.toLowerCase() === old.toLowerCase()
  if (!caseOnly && isInside(name.toLowerCase(), old.toLowerCase())) return collection   // can't go inside itself
  const labels = collection.labels.filter((l) => !isInside(l, old))
  const members = Object.fromEntries(Object.entries(collection.members).filter(([l]) => !isInside(l, old)))
  for (const from of collection.labels.filter((l) => isInside(l, old))) {
    const path = name + from.slice(old.length)
    const to = labels.find((l) => l.toLowerCase() === path.toLowerCase()) ?? path
    if (!labels.includes(to)) labels.push(to)
    members[to] = [...new Set([...members[to] ?? [], ...collection.members[from] ?? []])].sort()
  }
  // Groups the move left empty go too.
  let result = labels
  for (let group = labelParts(old).slice(0, -1); group.length; group = group.slice(0, -1)) {
    const path = group.join(':')
    if (members[path]?.length || result.some((l) => l.startsWith(`${path}:`))) break
    result = result.filter((l) => l !== path)
    delete members[path]
  }
  return { ...collection, labels: sortedLabels(result), members }
}

// MARK: Reading list (unread papers in your order, then the read ones)

const arranged = (items: ReadingItem[]) => [...items.filter((i) => !i.read), ...items.filter((i) => i.read)]

export function toggleListed(list: ReadingItem[], p: Paper, now: number): ReadingItem[] {
  if (list.some((i) => i.id === p.id)) return list.filter((i) => i.id !== p.id)
  return arranged([...list, { id: p.id, title: p.title, journal: displayJournal(p), date: p.date, read: false, added: toSwiftDate(now) }])
}

export function toggleRead(list: ReadingItem[], id: string): ReadingItem[] {
  const item = list.find((i) => i.id === id)
  return item ? arranged([...list.filter((i) => i.id !== id), { ...item, read: !item.read }]) : list
}

/** Puts an unread paper before another one, or first. */
export function moveUnread(list: ReadingItem[], id: string, before?: string): ReadingItem[] {
  const item = list.find((i) => i.id === id)
  if (!item || id === before) return list
  const others = list.filter((i) => i.id !== id)
  const at = before ? others.findIndex((i) => i.id === before) : 0
  return arranged([...others.slice(0, Math.max(at, 0)), { ...item, read: false }, ...others.slice(Math.max(at, 0))])
}
