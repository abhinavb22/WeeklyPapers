// Keeps the Mac's widgets up to date, through the helper in widget/main.swift. Only in the packaged app on a Mac.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { publishersSummary, widgetPapers, widgetReading, widgetSnapshot, type WidgetSources } from '../core/widgets'
import type { Library } from './library'
import type { JsonFile } from './store'
import type { Weekly } from './weekly'

const SETTLE = 1000
const RESTART_AFTER = 60_000

/** noSummaries: why Apple Intelligence can't write any. */
export interface WidgetsView { noSummaries?: string; summarizing: boolean }

interface Event { ready?: boolean; noSummaries?: string; read?: Record<string, boolean>; summary?: { id: string; text?: string }; reload?: string }
/** read: the marks last known to be the same here and in the widget. */
export interface WidgetsData { read: Record<string, boolean>; summaries: Record<string, string> }

/** Undefined without widgets: another system, a development run, or a build without the certificate. */
export function widgetHelper(): string | undefined {
  const path = join(dirname(process.execPath), 'weekly-papers-widgets')
  return process.platform === 'darwin' && existsSync(path) ? path : undefined
}

export class Widgets {
  onChange = () => {}
  private helper?: ChildProcess
  /** widget/reload.swift */
  private reload = (createRequire(import.meta.url)(join(process.resourcesPath, 'widgets.node')) as { reload(kind: string): void }).reload
  private ready = false
  private closing = false
  private noSummaries?: string
  private known: Record<string, boolean>
  private summaries: Record<string, string>
  /** What the widgets were last sent. */
  private sent: { snapshot?: string; reading?: string; minutes?: number } = {}
  private timer?: NodeJS.Timeout
  /** The paper being summarized, and ones that couldn't be. */
  private summarizing?: string
  private failed = new Set<string>()

  constructor(private path: string, private file: JsonFile<WidgetsData>, private library: Library, private weekly: Weekly) {
    const { read = {}, summaries = {} } = file.load() ?? {}
    this.known = read
    this.summaries = summaries
    this.start()
  }

  view = (): WidgetsView => ({ noSummaries: this.noSummaries, summarizing: this.summarizing !== undefined })

  private start() {
    const helper = this.helper = spawn(this.path, { stdio: ['pipe', 'pipe', 'ignore'] })
    createInterface({ input: helper.stdout }).on('line', (line) => this.receive(JSON.parse(line) as Event))
    helper.stdin.on('error', () => {})   // it ended; told below
    helper.on('error', (e) => console.error('The widgets’ helper didn’t start:', e))
    helper.on('close', () => {
      if (this.closing) return
      this.ready = false
      this.summarizing = undefined
      this.sent = {}
      setTimeout(() => { if (!this.closing) this.start() }, RESTART_AFTER)
    })
  }

  private send = (command: object) => { this.helper?.stdin?.write(`${JSON.stringify(command)}\n`) }

  private receive({ ready, noSummaries, read, summary, reload }: Event) {
    if (reload) this.reload(reload)
    if (ready) { this.ready = true; this.noSummaries = noSummaries; this.onChange() }
    if (read) {
      // Ticked in the widget, maybe while the app was closed.
      for (const { id, read: here } of this.library.reading) {
        if (id in read && id in this.known && read[id] !== this.known[id] && read[id] !== here) this.library.toggleRead(id)
      }
      this.known = { ...this.known, ...read }
      this.save()
      this.sent.reading = undefined
    }
    if (summary) {
      this.summarizing = undefined
      if (summary.text) this.summaries[summary.id] = summary.text
      else this.failed.add(summary.id)
      this.save()
      this.onChange()
    }
    if (ready || read || summary) this.changed()
  }

  private save() { this.file.save({ read: this.known, summaries: this.summaries }) }

  /** Something may have changed. Changes come in bursts, and macOS limits how often widgets are redrawn. */
  changed() {
    this.timer ??= setTimeout(() => { this.timer = undefined; this.publish() }, SETTLE)
  }

  private publish() {
    if (!this.ready) return
    const sources: WidgetSources = { ...this.weekly.widgetSources, summaries: this.summaries }
    const { rotationMinutes } = sources.settings
    const snapshot = widgetSnapshot(sources, Date.now())
    const text = snapshot && JSON.stringify({ ...snapshot, updated: 0 })
    if ((text && text !== this.sent.snapshot) || rotationMinutes !== this.sent.minutes) {
      this.send({ rotationMinutes, ...(snapshot && { snapshot }) })
      this.sent.snapshot = text
      this.sent.minutes = rotationMinutes
    }
    const { reading, collection } = this.library
    const items = widgetReading(reading, collection), list = JSON.stringify([items, collection.labels])
    if (list !== this.sent.reading) {
      this.send({ reading: { items, labels: collection.labels, known: this.known } })
      this.sent.reading = list
      this.known = Object.fromEntries(items.map((i) => [i.id, i.read]))
      this.save()
    }
    this.summarize(sources)
  }

  /** One at a time, only for papers in the widget. */
  private summarize(sources: WidgetSources) {
    if (sources.settings.summarySource !== 'ai' || this.noSummaries || this.summarizing) return
    const papers = widgetPapers(sources)
    const next = papers.find((p) => !this.summaries[p.id] && !this.failed.has(p.id) && publishersSummary(sources.data, p))
    if (next) {
      this.summarizing = next.id
      this.send({ summarize: { id: next.id, title: next.title, text: publishersSummary(sources.data, next) } })
    } else if (papers.length && Object.keys(this.summaries).length > papers.length + 200) {
      this.summaries = Object.fromEntries(papers.flatMap((p) => this.summaries[p.id] ? [[p.id, this.summaries[p.id]]] : []))
      this.save()
    }
    this.onChange()
  }

  rewriteSummaries() {
    this.summaries = {}
    this.failed.clear()
    this.save()
    this.changed()
  }

  /** What's still to be shown, when quitting. The helper ends by itself once it has done what it was sent. */
  async finish() {
    this.closing = true
    clearTimeout(this.timer)
    this.publish()
    const { helper } = this
    if (helper && helper.exitCode === null) await new Promise<void>((resolve) => { helper.once('close', () => resolve()); helper.stdin?.end() })
    await this.file.saved()
  }
}
