// The paper last sent from a browser: looking it up, then in Collections or not found.
import { describe, pageAsPaper, resolve, type AddRequest } from '../core/browserAdd'
import type { Library } from './library'

export type BrowserAddView =
  | { id: number; lookingUp: string }
  | { id: number; paper: string; existed: boolean }
  | { id: number; problem: string; title?: string; canAddPage: boolean }

export class BrowserAdd {
  onChange = () => {}
  view?: BrowserAddView
  private asked: AddRequest = {}
  private count = 0
  private cancelled = new Set<number>()

  constructor(private library: Library) {}

  /** Another one sent meanwhile takes over the sheet, but this one is still added. */
  async receive(asked: AddRequest) {
    const id = ++this.count
    this.asked = asked
    this.show({ id, lookingUp: describe(asked) })
    const answer = await resolve(asked).catch((e: Error) => ({ reason: `Something went wrong: ${e.message}` }))
    if (this.cancelled.delete(id)) return
    const next: BrowserAddView = 'paper' in answer ? { id, ...this.add(answer.paper) } : { id, problem: answer.reason, title: asked.title, canAddPage: pageAsPaper(asked) !== undefined }
    if (id === this.count) this.show(next)
  }

  private add(paper: Parameters<Library['add']>[0]): { paper: string; existed: boolean } {
    const copy = this.library.copyOf(paper)
    if (!copy) {
      this.library.add(paper)
      void this.library.complete(paper)
    } else if (copy.id in this.library.collection.removing) this.library.toggleRemoving(copy.id)   // wanted after all
    return { paper: (copy ?? paper).id, existed: copy !== undefined }
  }

  /** Only when asked to. */
  addPage() {
    const paper = pageAsPaper(this.asked)
    if (paper && this.view && 'problem' in this.view) this.show({ id: this.view.id, ...this.add(paper) })
  }

  /** Closes the sheet. While it's looking, nothing is added. */
  close(id: number) {
    if (this.view?.id !== id) return
    if ('lookingUp' in this.view) this.cancelled.add(id)
    this.show(undefined)
  }

  private show(view?: BrowserAddView) {
    this.view = view
    this.onChange()
  }
}
