/** A note open in an editor: what's typed, what's on disk, and keeping the two together. */
const SAVE_DELAY = 700
const { notes } = window.api

export class NoteFile {
  text = ''
  loaded = false
  error?: string
  /** Someone else's version, when both changed. */
  theirs?: string
  /** Something to show changed. */
  onChange = () => {}
  /** The text was replaced from outside. */
  onText: (text: string) => void = () => {}
  private id = crypto.randomUUID()
  /** What's on disk as far as we know; undefined when there's no file yet. */
  private known?: string
  private timer = 0
  private stop: (() => void)[]

  /** template: what a new note starts with. No file is made until something else is typed. */
  constructor(private file: string, private template = '') {
    this.stop = [
      notes.onSaved((saved, text, editor) => { if (saved === this.file && editor !== this.id) this.take(text) }),
      notes.onRenamed((from, to) => { if (from === this.file) this.file = to }),
      listen('focus', () => void this.load()),   // edited in Obsidian meanwhile?
      listen('beforeunload', () => void this.save(true)),
    ]
    void this.load()
  }

  private get dirty() { return this.loaded && this.text !== (this.known ?? this.template) }

  private async load() {
    if (this.dirty) return
    try {
      const text = await notes.read(this.file)
      if (this.dirty) return
      this.known = text
      this.error = undefined
      const first = !this.loaded
      this.loaded = true
      if (first || (text ?? this.template) !== this.text) this.show(text ?? this.template)
    } catch (e) {
      this.error = `Couldn’t open the note: ${(e as Error).message.replace(/^.*Error: /, '')}`
    }
    this.onChange()
  }

  /** Another editor saved this note. Its text is taken unless there's typing here, which is sent back shortly. */
  private take(text: string) {
    const waiting = this.dirty
    this.known = text
    if (waiting) return this.schedule()
    if (text !== this.text) this.show(text)
  }

  private show(text: string) {
    this.text = text
    this.onText(text)
  }

  typed(text: string) {
    if (text === this.text) return
    this.text = text
    this.schedule()
  }

  private schedule() {
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.save(), SAVE_DELAY)
  }

  /** leaving: the editor is closing. force: make the file even if nothing was typed. */
  async save(leaving = false, force = false) {
    clearTimeout(this.timer)
    if (!this.loaded || (!this.dirty && !(force && this.known === undefined)) || (this.theirs !== undefined && !leaving)) return
    const { text } = this
    const result = await notes.write(this.file, text, this.known, this.id, leaving)
    if (result.ok) {
      this.known = text
      this.error = undefined
    } else {
      this.theirs = result.theirs
      this.error = result.theirs === undefined ? result.error : undefined
    }
    this.onChange()
  }

  keepMine() {
    this.known = this.theirs
    this.theirs = undefined
    void this.save()
  }

  useTheirs() {
    this.known = this.theirs
    this.show(this.theirs!)
    this.theirs = undefined
    this.onChange()
  }

  async showInFolder() { await this.save(false, true); await notes.show(this.file) }
  async openInObsidian() { await this.save(false, true); await notes.openInObsidian(this.file) }

  close() {
    for (const stop of this.stop) stop()
    void this.save(true)
  }
}

function listen(event: 'focus' | 'beforeunload', listener: () => void) {
  window.addEventListener(event, listener)
  return () => window.removeEventListener(event, listener)
}
