// PDFs fetched for reading. The Mac app keeps these in the folder's tmp/, or in its own caches when the folder syncs between
// computers. Here they're always in the app's own folder. They're deleted after 30 days, so papers worth keeping are saved.
import { copyFile, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { suggestedFileName, type Paper } from '../core/papers'
import { checkPdf } from './files'

const KEEP_FOR = 30 * 86_400_000

export class Fetched {
  constructor(private folder: string) {}

  file = (p: Paper) => join(this.folder, suggestedFileName(p))
  has = (p: Paper) => existsSync(this.file(p))

  /** Takes in a PDF: its contents, or a file to copy. */
  async add(p: Paper, source: Uint8Array | string) {
    if (typeof source === 'string') await checkPdf(source)
    await mkdir(this.folder, { recursive: true })
    const arriving = `${this.file(p)}.new`
    await (typeof source === 'string' ? copyFile(source, arriving) : writeFile(arriving, source))
    await rename(arriving, this.file(p))
  }

  /** By the last change, so a copy that was marked recently stays. */
  async cleanUp(open: Set<string>) {
    for (const name of await readdir(this.folder).catch(() => [])) {
      const path = join(this.folder, name)
      const { mtimeMs } = await stat(path)
      if (Date.now() - mtimeMs > KEEP_FOR && !open.has(path)) await rm(path)
    }
  }
}
