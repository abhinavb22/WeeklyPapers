// A paper's note as pages at the end of its PDF. The .md note stays as it is.
import type { PrintedNote } from '../../main/notes'
import { createPdfClient, type PdfClient } from '../../pdf/client'
import type { ReaderSession } from '../session'

const { notes } = window.api
const pages = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`

let engine: PdfClient | undefined
/** One at a time, as there's one engine. */
let working: Promise<unknown> = Promise.resolve()

/** Adds the note's pages, replacing any added before, or only takes those away. Returns what to tell the user. */
export async function changeNotePages(note: PrintedNote & { paper: string }, remove: boolean, session?: ReaderSession): Promise<string> {
  const changed = session?.showsPaper ? await session.changeNotePages(note, remove) : await onDisk(note, remove)
  return changed ? told(changed, remove) : 'The paper is open, so this is done in its window.'
}

export function told({ removed, added }: { removed: number; added: number }, remove: boolean): string {
  if (remove) return removed ? `Removed ${pages(removed)} of notes from the paper.` : 'The paper has no pages of notes.'
  return removed ? `Updated the notes at the end of the paper (${pages(added)}, replacing ${removed}).` : `Added ${pages(added)} of notes at the end of the paper.`
}

/** Undefined when a reader has the PDF open, which does it instead. */
function onDisk(note: PrintedNote & { paper: string }, remove: boolean) {
  const result = working.then(async () => {
    const bytes = await notes.readPaper(note, remove)
    if (!bytes) return undefined
    engine ??= createPdfClient()
    const [size] = await engine.open(bytes)
    const { bytes: changed, ...counts } = await engine.withNotes(remove ? undefined : await notes.pdf(note, size))
    if (changed) {
      const saved = await notes.writePaper(note.paper, changed)
      if (!saved.ok) throw new Error(saved.error)
    }
    return counts
  })
  working = result.catch(() => {})
  return result
}
