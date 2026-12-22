import { open, readFile, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export interface OpenedPdf { name: string; bytes: Uint8Array }
export type SaveResult = { ok: true; name: string } | { ok: false; error: string }

const BUSY = ['EBUSY', 'EPERM', 'EACCES']

/** The open PDF on disk. Refuses to overwrite changes made by another app since it was read. */
export class PdfFile {
  private modified = 0
  constructor(readonly path: string) {}

  async read(): Promise<OpenedPdf> {
    this.modified = (await stat(this.path)).mtimeMs
    return { name: basename(this.path), bytes: await readFile(this.path) }
  }

  async write(bytes: Uint8Array): Promise<SaveResult> {
    try {
      if ((await stat(this.path)).mtimeMs !== this.modified) {
        return { ok: false, error: 'This PDF was changed by another app, so your marks weren’t saved into it.' }
      }
      await replaceFile(this.path, bytes)
      this.modified = (await stat(this.path)).mtimeMs
      return { ok: true, name: basename(this.path) }
    } catch (e) {
      return { ok: false, error: `Couldn’t save your marks into the PDF: ${(e as Error).message}` }
    }
  }
}

export const isPdf = (start: Uint8Array) => Buffer.from(start.buffer, start.byteOffset, Math.min(1024, start.length)).includes('%PDF-')

export async function checkPdf(path: string) {
  const handle = await open(path)
  const { buffer } = await handle.read(Buffer.alloc(1024), 0, 1024, 0).finally(() => handle.close())
  if (!isPdf(buffer)) throw new Error('that file isn’t a PDF')
}

export const replaceFile = (path: string, bytes: Uint8Array) => replaceWith(path, async (temporary) => {
  const handle = await open(temporary, 'w')
  try {
    await handle.writeFile(bytes)
    await handle.sync()
  } finally {
    await handle.close()
  }
})

/** Has a temporary file written beside the target and swaps it in. */
export async function replaceWith(path: string, write: (temporary: string) => Promise<void>) {
  const temporary = join(dirname(path), `.${basename(path)}.tmp`)
  try {
    await write(temporary)
    for (let attempt = 0; ; attempt++) {
      try {
        return await rename(temporary, path)
      } catch (e) {
        // Windows won't replace a file while a sync service or virus scanner has it open.
        if (attempt === 5 || !BUSY.includes((e as NodeJS.ErrnoException).code!)) throw e
        await sleep(200 * 2 ** attempt)
      }
    }
  } catch (e) {
    await rm(temporary, { force: true })
    throw e
  }
}
