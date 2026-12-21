import type { OpenedPdf } from '../main/files'
import type { Api } from '../preload'
import { createPdfClient } from '../pdf/client'
import type { Mark, RGB } from '../pdf/types'
import { Viewer } from './viewer'

declare global { interface Window { api: Api } }

/** MarkColor in App/Views/WebAndPDF.swift. */
const COLORS: Record<string, RGB> = {
  Yellow: [255, 219, 51], Green: [115, 219, 102], Blue: [115, 179, 255], Pink: [255, 128, 179], Purple: [184, 140, 255],
}
const SAVE_DELAY = 1500

type Tool = 'highlight' | 'underline'

const $ = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T
const pdf = createPdfClient()
const viewer = new Viewer(pdf, $('scroller'), $('pages'))
const dialog = $<HTMLDialogElement>('comment-dialog')
const commentText = $<HTMLTextAreaElement>('comment-text')
const color = $<HTMLSelectElement>('color')
color.append(...Object.keys(COLORS).map((name) => new Option(name)))

let tool: Tool | undefined
let dirty = false
let saveTimer = 0
let saving: Promise<void> = Promise.resolve()

// MARK: Opening and saving

async function show(opened: OpenedPdf | null) {
  if (!opened) return
  try {
    const sizes = await pdf.open(opened.bytes)
    dirty = false
    $('empty').hidden = true
    $('error').hidden = true
    document.title = opened.name
    for (const button of document.querySelectorAll<HTMLButtonElement>('header button')) button.disabled = false
    status('')
    await viewer.show(sizes)
  } catch (e) {
    showError((e as Error).message, false)
  }
}

async function openPdf() {
  await save()
  if (dirty) return
  await show(await window.api.open())
}

/** Saves one at a time; marks made while saving stay unsaved for the next round. */
function save(): Promise<void> {
  clearTimeout(saveTimer)
  return saving = saving.then(async () => {
    if (!dirty) return
    dirty = false
    status('Saving…')
    const result = await pdf.save().then(window.api.save).catch((e: Error) => ({ ok: false as const, error: e.message }))
    if (result.ok) { if (!dirty) status('Saved'); return }
    dirty = true
    status('Not saved')
    showError(result.error, true)
  })
}

async function saveCopy() {
  clearTimeout(saveTimer)
  await saving
  const wasDirty = dirty
  dirty = false
  const result = await window.api.saveCopy(await pdf.save())
  if (result?.ok) {
    document.title = result.name
    $('error').hidden = true
    status('Saved')
  } else {
    dirty ||= wasDirty
    if (result) showError(result.error, true)
  }
}

async function changed(change: Promise<void>) {
  dirty = true
  status('Edited')
  await change
  clearTimeout(saveTimer)
  saveTimer = window.setTimeout(save, SAVE_DELAY)
  await viewer.marksChanged()
}

function status(text: string) { $('status').textContent = text }

function showError(message: string, unsaved: boolean) {
  $('error').hidden = false
  $('error').querySelector('span')!.textContent = message
  $('error-copy').hidden = $('error-discard').hidden = !unsaved
}

window.addEventListener('beforeunload', (e) => {
  if (!dirty) return
  e.preventDefault()
  void save().then(() => { if (!dirty) window.close() })
})

// MARK: Marks

async function add(kind: Tool, comment = '', lines = viewer.selectedLines()) {
  viewer.clearSelection()
  await changed(pdf.addMark({ kind, color: COLORS[color.value], comment, lines }))
}

function setTool(next: Tool | undefined) {
  tool = next
  for (const kind of ['highlight', 'underline'] as const) $(kind).setAttribute('aria-pressed', String(kind === tool))
}

/** With text selected, marks it now; otherwise the tool stays on for every selection. */
function toolTapped(kind: Tool) {
  if (!tool && viewer.hasSelection) void add(kind)
  else setTool(tool === kind ? undefined : kind)
}

async function askComment(mark?: Mark): Promise<string> {
  commentText.value = mark?.comment ?? ''
  $('remove-mark').hidden = !mark
  dialog.returnValue = ''
  dialog.showModal()
  commentText.focus()
  await new Promise((resolve) => dialog.addEventListener('close', resolve, { once: true }))
  return dialog.returnValue
}

async function comment() {
  if (!viewer.hasSelection) return status('Select some text first, then click Comment.')
  const lines = viewer.selectedLines()
  if (await askComment() === 'ok') await add('highlight', commentText.value.trim(), lines)
}

viewer.onMarkMenu = async (mark) => {
  const answer = await askComment(mark)
  const text = commentText.value.trim()
  if (answer === 'remove') await changed(pdf.removeMark(mark.id))
  if (answer === 'ok' && text !== mark.comment) await changed(pdf.setComment(mark.id, text))
}
viewer.onSelected = () => { if (tool && viewer.hasSelection) void add(tool) }
viewer.onChange = () => {
  $('zoom').textContent = `${Math.round(viewer.zoom * 100)}%`
  $('page').textContent = `Page ${viewer.currentPage + 1} of ${viewer.pageCount}`
}

// MARK: Buttons and shortcuts

const actions = {
  open: openPdf,
  copy: saveCopy,
  highlight: () => toolTapped('highlight'),
  underline: () => toolTapped('underline'),
  comment,
  out: () => viewer.setZoom(viewer.zoom / 1.2),
  in: () => viewer.setZoom(viewer.zoom * 1.2),
  fit: () => viewer.fit(),
}
for (const [id, action] of Object.entries(actions)) $(id).onclick = () => void action()
$('error-copy').onclick = saveCopy
$('error-discard').onclick = () => { dirty = false; window.close() }

const shortcuts: Record<string, keyof typeof actions> = {
  'ctrl+o': 'open', 'ctrl+shift+s': 'copy', 'ctrl+alt+h': 'highlight', 'ctrl+alt+u': 'underline', 'ctrl+alt+m': 'comment',
  'ctrl+-': 'out', 'ctrl+=': 'in', 'ctrl++': 'in', 'ctrl+shift++': 'in', 'ctrl+0': 'fit',
}
window.addEventListener('keydown', (e) => {
  if (dialog.open) return
  if (e.key === 'Escape') { setTool(undefined); viewer.clearSelection(); return }
  const key = `${e.ctrlKey ? 'ctrl+' : ''}${e.shiftKey ? 'shift+' : ''}${e.altKey ? 'alt+' : ''}${e.key.toLowerCase()}`
  if (key === 'ctrl+c' && viewer.hasSelection) void navigator.clipboard.writeText(viewer.selectedText())
  const id = shortcuts[key]
  if (!id) return
  e.preventDefault()
  if (!$(id).disabled) void actions[id]()
})

void window.api.initial().then(show)
