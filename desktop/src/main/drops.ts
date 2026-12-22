// Files dropped on a paper's row. They're copied first, as they may not stay readable once the drop is over. Ported from App/PaperDrop.swift.
import { randomUUID } from 'node:crypto'
import { cp, mkdir, readFile, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { isPdfName, looksLikeMain, type SupplementFile } from '../core/supplements'
import { plainTitle, type Paper } from '../core/papers'
import type { PdfAbout } from '../pdf/types'

/** hasMain: the paper's PDF is saved already. */
export interface DropView { id: string; title: string; hasMain: boolean; files: SupplementFile[] }
interface Drop { paper: Paper; folder: string; paths: string[]; view: DropView }

export class Drops {
  private drops = new Map<string, Drop>()
  constructor(private folder: string) {}

  async take(paper: Paper, hasMain: boolean, paths: string[]): Promise<DropView> {
    const id = randomUUID(), folder = join(this.folder, `weekly-papers-drop-${id}`)
    const files: SupplementFile[] = [], copies: string[] = []
    try {
      for (const [i, path] of paths.entries()) {
        const about = await stat(path)
        const copy = join(folder, String(i), basename(path))   // two may have the same name
        await mkdir(join(folder, String(i)), { recursive: true })
        await cp(path, copy, { recursive: true })
        copies.push(copy)
        files.push({ name: basename(path), folder: about.isDirectory(), size: about.isDirectory() ? undefined : about.size })
      }
    } catch (e) {
      await rm(folder, { recursive: true, force: true })
      throw e
    }
    const view = { id, title: plainTitle(paper), hasMain, files }
    this.drops.set(id, { paper, folder, paths: copies, view })
    return view
  }

  of(id: string): Drop {
    const drop = this.drops.get(id)
    if (!drop) throw new Error('these files are gone; drop them again')
    return drop
  }

  read(id: string, index: number): Promise<Uint8Array> {
    const { paths } = this.of(id)
    if (!isPdfName(paths[index] ?? '')) throw new Error('that isn’t a PDF')
    return readFile(paths[index])
  }

  looksLikeMain = (id: string, about: PdfAbout) => looksLikeMain(this.of(id).paper, about)

  async forget(id: string) {
    const drop = this.drops.get(id)
    this.drops.delete(id)
    if (drop) await rm(drop.folder, { recursive: true, force: true })
  }

  forgetAll = () => Promise.all([...this.drops.keys()].map((id) => this.forget(id)))
}
