import { readFileSync, renameSync } from 'node:fs'
import { replaceFile } from './files'

/** A JSON file in the app's own folder. Saves happen one after another. */
export class JsonFile<T extends object> {
  private saving: Promise<void> = Promise.resolve()
  /** Whether there was a whole file when it was loaded. */
  found = false
  /** The last save didn't work. */
  failed = false
  constructor(readonly path: string) {}

  /** Undefined when there's none yet. A damaged file is kept aside, not overwritten. */
  load(): Partial<T> | undefined {
    let text
    try {
      text = readFileSync(this.path, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw e
    }
    try {
      const value = JSON.parse(text)
      this.found = true
      return value
    } catch {
      renameSync(this.path, `${this.path}.damaged-${Date.now()}`)
      return undefined
    }
  }

  save(value: T) {
    const bytes = Buffer.from(JSON.stringify(value))
    this.saving = this.saving.then(() => replaceFile(this.path, bytes)).then(() => { this.failed = false }, (e) => {
      this.failed = true
      console.error(`Couldn’t save ${this.path}:`, e)
    })
  }

  saved = () => this.saving
}
