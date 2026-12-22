import { defaultKeymap, history, historyKeymap, redo, undo } from '@codemirror/commands'
import { Annotation, Compartment, EditorSelection, EditorState } from '@codemirror/state'
import { EditorView, keymap, type Command } from '@codemirror/view'
import { live } from './live'
import { editorStyles } from './markdown'

/** Text that came from elsewhere, so it isn't typing. */
const outside = Annotation.define<boolean>()
const editors = new WeakMap<Element, NoteTextEditor>()

const LIST_ITEM = /^(\s*)([-*+]|(\d+)([.)]))(\s+)(\[[ xX]\]\s+)?/

/** Enter goes on with the list; on an empty item it ends the list. */
const continueList: Command = (view) => {
  const { main } = view.state.selection
  const line = view.state.doc.lineAt(main.head)
  const item = LIST_ITEM.exec(line.text)
  if (!main.empty || !item || main.head < line.from + item[0].length) return false
  if (line.text.length === item[0].length) {
    view.dispatch({ changes: { from: line.from, to: line.to }, userEvent: 'delete' })
    return true
  }
  const [, space, bullet, number, dot, gap, task] = item
  view.dispatch(view.state.replaceSelection(`\n${space}${number ? Number(number) + 1 + dot : bullet}${gap}${task ? '[ ] ' : ''}`), { userEvent: 'input', scrollIntoView: true })
  return true
}

const indentItem = (by: 1 | -1): Command => (view) => {
  const line = view.state.doc.lineAt(view.state.selection.main.head)
  if (!LIST_ITEM.test(line.text)) return false
  const space = /^( {1,2}|\t)?/.exec(line.text)![0].length
  if (by === 1) view.dispatch({ changes: { from: line.from, insert: '  ' }, userEvent: 'input' })
  else if (space) view.dispatch({ changes: { from: line.from, to: line.from + space }, userEvent: 'delete' })
  return true
}

interface Events { typed: (text: string) => void; pictures: (files: File[]) => Promise<string[]>; open: (link: string) => void }

export class NoteTextEditor {
  private view: EditorView
  private style = new Compartment()

  constructor(private host: HTMLElement, events: Events, isLive: boolean) {
    // Its own style scope, which lets the editor add styles without loosening the page's rules.
    const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
    const insertPictures = (files: File[], at?: number) => {
      const pictures = files.filter((f) => f.type.startsWith('image/'))
      if (!pictures.length) return false
      void events.pictures(pictures).then((names) => { if (names.length) this.insertBlock(names.map((n) => `![[${n}]]`).join('\n'), at) })
      return true
    }
    this.view = new EditorView({
      parent: root, root,
      state: EditorState.create({
        extensions: [
          history(), keymap.of([{ key: 'Enter', run: continueList }, { key: 'Tab', run: indentItem(1), shift: indentItem(-1) }, ...historyKeymap, ...defaultKeymap]),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': 'Note', ...(navigator.platform.startsWith('Mac') ? { spellcheck: 'true' } : {}) }),   // elsewhere it would download dictionaries
          this.style.of(isLive ? live : []),
          EditorView.updateListener.of((u) => { if (u.docChanged && !u.transactions.some((t) => t.annotation(outside))) events.typed(u.state.doc.toString()) }),
          EditorView.domEventHandlers({
            paste: (e) => {
              const data = e.clipboardData
              // Text from Word or a web page comes with a picture of itself.
              if (!data || (data.getData('text/plain') && data.types.includes('text/html')) || !insertPictures([...data.files])) return false
              e.preventDefault()
              return true
            },
            drop: (e, view) => {
              if (!insertPictures([...e.dataTransfer?.files ?? []], view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? undefined)) return false
              e.preventDefault()
              e.stopPropagation()
              return true
            },
            mousedown: (e) => {
              const link = (e.target as Element).closest<HTMLElement>('[data-href]')?.dataset.href
              if (!link || !(e.metaKey || e.ctrlKey)) return false
              events.open(link)
              return true
            },
          }),
          EditorView.theme({
            '&': { height: '100%', color: 'var(--note-text)', fontSize: '14.5px' },
            '&.cm-focused': { outline: 'none' },
            '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.55', padding: '12px 0 40vh' },
            '.cm-content': { padding: '0 22px', caretColor: 'var(--note-text)' },
            '.cm-line': { padding: '1px 0' },
          }),
        ],
      }),
    })
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, editorStyles(host.ownerDocument)]
    editors.set(host, this)
  }

  setLive(on: boolean) { this.view.dispatch({ effects: this.style.reconfigure(on ? live : []) }) }

  /** Only what differs is replaced, so the cursor stays with its text. toEnd: for a note that was just opened. */
  setText(text: string, toEnd: boolean) {
    const old = this.view.state.doc.toString()
    let start = 0
    while (start < old.length && start < text.length && old[start] === text[start]) start++
    let same = 0
    while (same < old.length - start && same < text.length - start && old[old.length - 1 - same] === text[text.length - 1 - same]) same++
    this.view.dispatch({
      changes: { from: start, to: old.length - same, insert: text.slice(start, text.length - same) },
      ...(toEnd ? { selection: EditorSelection.cursor(text.length) } : {}),
      annotations: outside.of(true),
    })
  }

  /** On lines of its own, at the cursor unless told where. */
  insertBlock(block: string, at?: number) {
    const { state } = this.view
    const from = at ?? state.selection.main.from, to = at ?? state.selection.main.to
    const text = `${from > state.doc.lineAt(from).from ? '\n' : ''}${block}\n`
    this.view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: 'input', scrollIntoView: true })
    this.view.focus()
  }

  append(text: string) {
    const { doc } = this.view.state
    const end = doc.toString()
    const gap = end.endsWith('\n\n') || !end ? '' : end.endsWith('\n') ? '\n' : '\n\n'
    this.view.dispatch({ changes: { from: doc.length, insert: gap + text }, selection: { anchor: doc.length + gap.length + text.length }, userEvent: 'input', scrollIntoView: true })
  }

  step(command: 'undo' | 'redo') { (command === 'undo' ? undo : redo)(this.view) }
  measure() { this.view.requestMeasure() }

  destroy() {
    editors.delete(this.host)
    this.view.destroy()
  }
}

/** Undo or Redo from the menu, in whatever is being typed in. */
export function undoTyping(command: 'undo' | 'redo', page = document) {
  const editor = page.activeElement && editors.get(page.activeElement)
  if (editor) editor.step(command)
  else page.execCommand(command)
}
