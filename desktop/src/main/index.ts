import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeTheme, net, powerMonitor, protocol, screen, shell, type IpcMainInvokeEvent, type MenuItemConstructorOptions, type WebContents } from 'electron'
import { mkdir, stat } from 'node:fs/promises'
import { hostname } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { setFetch } from '../core/http'
import { linkArgument, readLink } from '../core/browserAdd'
import { BOOKMARK } from '../core/bookmark'
import type { Person } from '../core/people'
import { searchOrcid } from '../core/peopleSearch'
import { FORMATS, isStyle, writeCitations, type CitationFormat } from '../core/citations'
import { articleURL, arxivIdOf, CONTENT_TYPES, displayJournal, doiOf, doiURL, plainTitle, pmidOf, TYPE_TITLES, type Paper } from '../core/papers'
import type { Wording } from '../core/email'
import { noteEntry } from '../core/notes'
import type { ImportFields, ManualDraft } from '../core/imports'
import { opensInBrowser, proxied } from '../core/pdfs'
import type { Settings } from '../core/settings'
import { opensHere } from '../core/supplements'
import type { TopicGroup } from '../core/topics'
import type { PageSize, PdfAbout } from '../pdf/types'
import { Backups } from './backups'
import { BrowserAdd } from './browserAdd'
import { Downloads } from './downloads'
import { Drops } from './drops'
import { Folder, type Backup } from './folder'
import { notePdf, usualPage } from './notePdf'
import { Fetched } from './fetched'
import { FullIssues } from './fullIssues'
import { PdfFile, replaceFile } from './files'
import { createMenu, styleItem, type Command } from './menu'
import { Citations } from './citations'
import { Imports } from './imports'
import { Library } from './library'
import { Notes, type PrintedNote } from './notes'
import { Publishers } from './publishers'
import { Reader } from './reader'
import { Secret } from './secrets'
import { JsonFile } from './store'
import { devicesIn, Sync } from './sync'
import { canUpdate, Updates } from './updates'
import { widgetHelper, Widgets } from './widgets'
import { ZipExport } from './zipExport'
import { Weekly, type TopicCount, type View } from './weekly'

const PDF_FILTER = [{ name: 'PDF', extensions: ['pdf'] }]
const CONTENT_POLICY = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'"
/** Pictures in notes: app://weeklypapers/note-picture/<as written in the note> */
const NOTE_PICTURE = '/note-picture/'
const CHECK_EVERY = 15 * 60_000
/** The title font "New York", read from macOS as it may not be shipped with an app. */
const NEW_YORK = '/System/Library/Fonts/NewYork.ttf'
const rendererFolder = join(import.meta.dirname, '../renderer')

let main: BrowserWindow | undefined
let settings: BrowserWindow | undefined
/** The tab it opens at. */
let settingsTab: string | undefined
let weekly: Weekly
let library: Library
let sync: Sync
let backups: Backups
let widgets: Widgets | undefined
let updates: Updates | undefined
let notes: Notes
let zips: ZipExport
let fetched: Fetched
let downloads: Downloads
let fullIssues: FullIssues
let drops: Drops
let publishers: Publishers
let citations: Citations
let imports: Imports
let browserAdd: BrowserAdd
/** A link that came while the app was starting. */
let waitingLink: string | undefined
const readers = new Map<WebContents, Reader>()

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

// MARK: Windows

const addressOf = (page: '' | '?reader' | '?print' | '?settings') => (process.env.ELECTRON_RENDERER_URL ?? 'app://weeklypapers/index.html') + page
const webPreferences = { preload: join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false }

/** Every window follows this, through prefers-color-scheme. */
function useAppearance() {
  const { appearance } = weekly.state.settings
  nativeTheme.themeSource = appearance === 'light' || appearance === 'dark' ? appearance : 'system'
}

function openWindow(page: '' | '?reader', width: number): BrowserWindow {
  const window = new BrowserWindow({
    width,
    height: 900,
    minWidth: 760,
    minHeight: 400,
    // On a Mac the page's own toolbar is the title bar.
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 18, y: 19 } } : {}),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1C1C1E' : '#F7F8FA',
    webPreferences,
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  void window.loadURL(addressOf(page))
  return window
}

function showMain() {
  if (main) {
    if (main.isMinimized()) main.restore()
    main.focus()
    return
  }
  main = openWindow('', 1200)
  main.on('closed', () => { main = undefined; settings?.close() })
}

/** A window of its own, the size it had in the Swift app. */
function openSettings(tab?: string) {
  if (settings) {
    if (tab) settings.webContents.send('settings:tab', tab)
    settings.focus()
    return
  }
  settingsTab = tab
  const mac = process.platform === 'darwin'
  settings = new BrowserWindow({
    title: 'Settings', width: 760, height: mac ? 708 : 680, useContentSize: true, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    ...(mac ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 9, y: 9 } } : { autoHideMenuBar: true }),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1E1E1E' : '#FFFFFF',
    webPreferences,
  })
  settings.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  settings.webContents.on('will-navigate', (event) => event.preventDefault())
  settings.on('closed', () => { settings = undefined })
  void settings.loadURL(addressOf('?settings'))
}

const showView = () => { for (const window of [main, settings]) window?.webContents.send('view', view()) }

/** For a paper, one of its supplementary PDFs, or any PDF. */
function openReader(what: { paper: Paper; path?: string } | { path: string }) {
  const already = [...readers.values()].find((r) => what.path ? r.file?.path === what.path : 'paper' in what && r.paper?.id === (library.copyOf(what.paper) ?? what.paper).id && r.supplement === undefined)
  if (already) {
    if (already.window.isMinimized()) already.window.restore()
    return already.window.focus()
  }
  const window = openWindow('?reader', 1200)
  const { webContents } = window
  const sources = { fullIssues, library, fetched, downloads, publishers, proxyPrefix: () => weekly.proxyPrefix, typeLabel: weekly.labelOf }
  allowPopOuts(window)
  readers.set(webContents, new Reader(window, sources, 'paper' in what ? what.paper : undefined, what.path))
  webContents.on('destroyed', () => readers.delete(webContents))
}

/** Windows a reader draws itself: a copy of its PDF, or its notes. By their pages, with the reader they belong to. */
const popOuts = new Map<WebContents, BrowserWindow>()

function allowPopOuts(reader: BrowserWindow) {
  const { webContents } = reader
  webContents.setWindowOpenHandler(({ url, frameName }) => {
    const notes = frameName === 'notes'
    if (url !== 'about:blank' || !(notes || frameName.startsWith('copy-'))) return { action: 'deny' }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        ...besideReader(reader, notes), minWidth: 380, minHeight: 320, title: notes ? 'Notes' : 'PDF', autoHideMenuBar: true, titleBarStyle: 'default',
        backgroundColor: nativeTheme.shouldUseDarkColors ? '#1C1C1E' : '#F7F8FA', webPreferences: { preload: undefined, sandbox: true, contextIsolation: true, nodeIntegration: false },
      },
    }
  })
  webContents.on('did-create-window', (window, { frameName }) => {
    const page = window.webContents
    page.setWindowOpenHandler(() => ({ action: 'deny' }))
    page.on('will-navigate', (event) => event.preventDefault())
    popOuts.set(page, reader)
    page.on('destroyed', () => popOuts.delete(page))
    if (frameName === 'notes') dockWhenDropped(window, reader)
  })
}

/** On another display if there is one, otherwise next to the reader, over its edge if there's no room. */
function besideReader(reader: BrowserWindow, notes: boolean): Electron.Rectangle {
  const own = reader.getBounds(), here = screen.getDisplayMatching(own)
  const step = [...popOuts.values()].filter((r) => r === reader).length * 28   // several don't cover each other
  const other = screen.getAllDisplays().find((d) => d.id !== here.id)?.workArea
  if (other) {
    const width = Math.min(notes ? 720 : 900, other.width - 80), height = Math.min(notes ? 900 : Infinity, other.height - 80)
    return { x: Math.round(other.x + (other.width - width) / 2 + step), y: Math.round(other.y + (other.height - height) / 2 + step), width, height }
  }
  const area = here.workArea, width = Math.min(notes ? 560 : 640, area.width), height = Math.min(own.height, area.height)
  return { x: Math.max(area.x, Math.min(own.x + own.width + 12, area.x + area.width - width) - step), y: Math.max(area.y, Math.min(own.y + step, area.y + area.height - height)), width, height }
}

/** Dragged onto its reader and held there, the notes go back into it. (Letting go can't be told from holding still.) */
function dockWhenDropped(notes: BrowserWindow, reader: BrowserWindow) {
  const over = () => {
    if (reader.isDestroyed() || reader.isMinimized()) return false
    const { x, y } = screen.getCursorScreenPoint(), b = reader.getBounds()
    return x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height
  }
  let fromOutside = false, still: NodeJS.Timeout | undefined, ended: NodeJS.Timeout | undefined, dragging = false, shown = false
  const show = (on: boolean) => { if (on !== shown && !reader.isDestroyed()) { shown = on; reader.webContents.send('reader:notes-over', on) } }
  // Only a drag by hand tells before it moves.
  notes.on('will-move', () => { if (!dragging) { dragging = true; fromOutside = !over() } })
  notes.on('move', () => {
    if (!dragging) return
    clearTimeout(still)
    clearTimeout(ended)
    const on = fromOutside && over()
    show(on)
    if (on) still = setTimeout(() => { if (over()) { show(false); reader.webContents.send('reader:dock-notes'); reader.focus() } }, 600)
    ended = setTimeout(() => { dragging = false; show(false) }, 1000)
  })
  notes.on('closed', () => { clearTimeout(still); clearTimeout(ended); show(false) })
}

/** Not a link to one, as from the browser button. */
const pdfArgument = (args: string[]) => args.slice(1).find((a) => a.toLowerCase().endsWith('.pdf') && !linkArgument([a]))

/** From the browser, or the Mac app's widget. */
function openLink(link: string) {
  if (!browserAdd) { waitingLink = link; return }
  const what = readLink(link)
  const paper = what && 'open' in what ? weekly.paper(what.open) : undefined
  if (paper) return openReader({ paper })
  showMain()
  if (what && 'readingList' in what) sendWhenLoaded('readingList')
  if (what && 'add' in what) void browserAdd.receive(what.add)
}

async function choosePdfs(window: BrowserWindow | undefined, several: boolean): Promise<string[]> {
  const options = { filters: PDF_FILTER, properties: ['openFile' as const, ...(several ? ['multiSelections' as const] : [])] }
  return (await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options))).filePaths
}
const choosePdf = async (window?: BrowserWindow): Promise<string | undefined> => (await choosePdfs(window, false))[0]

async function run(command: Command) {
  const window = BrowserWindow.getFocusedWindow() ?? undefined
  const reader = window && (popOuts.get(window.webContents) ?? window)
  if (command === 'weekly') showMain()
  else if (command === 'folder') await chooseFolder(window)
  else if (command === 'refresh') void weekly.refresh(true)
  else if (command === 'updates') await updates?.ask(window)
  else if (command === 'settings') openSettings()
  else if (command === 'open') {
    const path = await choosePdf(window)
    if (path) openReader({ path })
  }
  else if (reader && readers.has(reader.webContents)) reader.webContents.send('command', command)
  else if (command === 'notes') {
    showMain()
    sendWhenLoaded(command)
  }
  else if (command === 'find' || command === 'undo' || command === 'redo') window?.webContents.send('command', command)
  else if (window && window !== settings && command in ZOOM) window.webContents.zoomLevel = command === 'fit' ? 0 : window.webContents.zoomLevel + ZOOM[command as keyof typeof ZOOM]
}

function sendWhenLoaded(command: Command) {
  const { webContents } = main!
  if (webContents.isLoading()) webContents.once('did-finish-load', () => webContents.send('command', command))
  else webContents.send('command', command)
}

/** The weekly window zooms as a whole, like a web page. */
const ZOOM = { zoomIn: 0.5, zoomOut: -0.5, fit: 0 }

// MARK: Reader

const windowOf = (event: IpcMainInvokeEvent) => BrowserWindow.fromWebContents(event.sender)!
const readerOf = (event: IpcMainInvokeEvent) => readers.get(event.sender)!

ipcMain.handle('menu', (event, items: string[]) => new Promise<number | undefined>((resolve) => {
  const menu = Menu.buildFromTemplate(items.map((label, i): MenuItemConstructorOptions => ({ label, click: () => resolve(i) })))
  // Closing may be reported before the click.
  menu.popup({ window: windowOf(event), callback: () => setTimeout(resolve, 200) })
}))

ipcMain.handle('reader:view', (event) => readerOf(event).view())
ipcMain.handle('reader:read', (event) => readerOf(event).file!.read())
ipcMain.handle('reader:write', (event, bytes: Uint8Array) => readerOf(event).file!.write(bytes))
ipcMain.handle('reader:browser', (event) => readerOf(event).openAgain())
ipcMain.handle('reader:again', (event) => readerOf(event).start())
ipcMain.handle('reader:suggested', (event) => readerOf(event).useSuggested())
ipcMain.handle('reader:place', (event, area: Electron.Rectangle) => readerOf(event).place(area))

ipcMain.handle('reader:save-copy', async (event, bytes: Uint8Array, move: boolean) => {
  const reader = readerOf(event)
  const { filePath } = await dialog.showSaveDialog(windowOf(event), { defaultPath: join(app.getPath('documents'), basename(reader.file!.path)), filters: PDF_FILTER })
  if (!filePath) return null
  try {
    await replaceFile(filePath, bytes)
    if (move) await reader.moveTo(filePath)
    return { ok: true, name: basename(filePath) }
  } catch (e) {
    return { ok: false, error: `Couldn’t save the copy: ${(e as Error).message}` }
  }
})

ipcMain.handle('reader:save', async (event) => {
  if (!library.folder && !await chooseFolder(windowOf(event))) return
  await attempt(windowOf(event), 'Couldn’t save the PDF', () => readerOf(event).save())
})

ipcMain.handle('reader:unsave', async (event) => {
  if (!await confirm(windowOf(event), `Move the PDF to the ${TRASH}?`, 'The paper stays in Collections with its labels, and you can go on reading.', 'Move')) return
  await attempt(windowOf(event), 'Couldn’t move the PDF', () => readerOf(event).unsave())
})

ipcMain.handle('reader:choose', async (event) => {
  const path = await choosePdf(windowOf(event))
  if (path) await readerOf(event).use(path)
})

/** For the paper that's waiting for its PDF; otherwise it's just another PDF to read. */
ipcMain.handle('reader:drop', async (event, path: string) => {
  const reader = readerOf(event)
  if (reader.paper && !reader.file && reader.supplement === undefined) await reader.use(path)
  else if (path.toLowerCase().endsWith('.pdf')) openReader({ path })
})

// MARK: Notes

/** Only the app's own pages: the sign-in window shows someone else's. */
const tell = (channel: string, ...args: unknown[]) => { for (const page of [main?.webContents, ...readers.keys()]) page?.send(channel, ...args) }

ipcMain.handle('notes:list', () => notes.list())
ipcMain.handle('notes:read', (_, file: string) => notes.read(file))
ipcMain.handle('notes:write', (_, file: string, text: string, known: string | undefined, editor: string, leaving?: boolean) => notes.write(file, text, known, editor, leaving))
ipcMain.handle('notes:of-paper', async (event) => {
  const { paper } = readerOf(event)
  return paper && notes.forPaper(paper)
})
ipcMain.handle('notes:papers', () => notes.choices())
ipcMain.handle('notes:create', async (event, title: string) => {
  if (!library.folder && !await chooseFolder(windowOf(event))) return
  let file: string | undefined
  await attempt(windowOf(event), 'Couldn’t create the note', async () => { file = await notes.create(title) })
  return file
})
ipcMain.handle('notes:rename', async (event, from: string, title: string) => {
  let file: string | undefined
  await attempt(windowOf(event), 'Couldn’t rename the note', async () => { file = await notes.rename(from, title) })
  return file
})
ipcMain.handle('notes:remove', async (event, file: string) => {
  if (!await confirm(windowOf(event), `Move this note to the ${TRASH}?`, `“${file}” can be put back from there.`, 'Move')) return false
  let gone = false
  await attempt(windowOf(event), 'Couldn’t move the note', async () => { await notes.remove(file); gone = true })
  return gone
})
ipcMain.handle('notes:show', (_, file: string) => shell.showItemInFolder(notes.path(file)))
ipcMain.handle('notes:has-obsidian', () => app.getApplicationNameForProtocol('obsidian://') !== '')
ipcMain.handle('notes:obsidian', (_, file: string) => shell.openExternal(`obsidian://open?path=${encodeURIComponent(notes.path(file))}`))
ipcMain.handle('notes:choose-pictures', async (event) => {
  const { filePaths } = await dialog.showOpenDialog(windowOf(event), {
    message: 'Choose pictures for this note. They’re copied into Notes/attachments.', properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'] }],
  })
  return addPictures(windowOf(event), filePaths)
})
ipcMain.handle('notes:add-pictures', (event, sources: (string | Uint8Array)[]) => addPictures(windowOf(event), sources))
ipcMain.handle('notes:link', (_, url: string) => { if (/^(https?|mailto):/i.test(url)) return shell.openExternal(url) })

// MARK: Notes as PDF pages

/** Never shown: only for printing. */
function printer() {
  const window = new BrowserWindow({ show: false, webPreferences })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  return { window, loaded: window.loadURL(addressOf('?print')) }
}
function printed({ file, text, paper: id }: PrintedNote, size: PageSize) {
  const paper = id === undefined ? undefined : weekly.paper(id)
  return notePdf(printer, text, paper ? plainTitle(paper) : noteEntry(file, 0, text).title, size)
}
/** Papers' PDFs that notes are being added to, which mustn't change meanwhile. */
const receiving = new Map<string, PdfFile>()

ipcMain.handle('notes:pdf', (_, note: PrintedNote, size: PageSize) => printed(note, size))
ipcMain.handle('notes:export-pdf', async (event, note: PrintedNote, size?: PageSize) => {
  const { filePath } = await dialog.showSaveDialog(windowOf(event), { defaultPath: join(notes.folder ?? app.getPath('documents'), note.file.replace(/\.md$/i, '.pdf')), filters: PDF_FILTER })
  if (!filePath) return undefined
  await replaceFile(filePath, await printed(note, size ?? usualPage()))
  return basename(filePath)
})
ipcMain.handle('notes:read-paper', async (_, note: PrintedNote & { paper: string }, remove: boolean) => {
  const paper = fileOwner(note.paper)
  if (!library.isSaved(paper) && downloads.has(paper)) await downloads.fetch(paper)
  const path = library.isSaved(paper) ? library.folder!.file(paper) : fetched.has(paper) ? fetched.file(paper) : undefined
  if (!path) throw new Error('This paper has no PDF yet. Get its PDF first, then add the notes.')
  const reader = [...readers.values()].find((r) => r.file?.path === path)
  if (reader) {
    if (reader.window.isMinimized()) reader.window.restore()
    reader.window.focus()
    reader.window.webContents.send('reader:note-pages', note, remove)
    return undefined
  }
  const file = new PdfFile(path)
  receiving.set(note.paper, file)
  return (await file.read()).bytes
})
ipcMain.handle('notes:write-paper', async (_, id: string, bytes: Uint8Array) => {
  const file = receiving.get(id)!
  receiving.delete(id)
  return file.write(bytes)
})

async function addPictures(window: BrowserWindow, sources: (string | Uint8Array)[]): Promise<string[]> {
  const names: string[] = []
  for (const source of sources) await attempt(window, 'Couldn’t add the picture', async () => { names.push(await notes.addPicture(source)) })
  return names
}

// MARK: Weekly

const view = (): View => ({ ...weekly.view(publishers.savedAt), downloading: downloads.left, exporting: zips.busy, fullIssues: fullIssues.view(), sync: sync.view(), backup: backups.view(), widgets: widgets?.view(), update: updates?.ready })

ipcMain.handle('weekly:view', () => view())
ipcMain.handle('settings:open', (_, tab?: string) => openSettings(tab))
ipcMain.handle('settings:first-tab', () => settingsTab)
ipcMain.handle('update:install', () => updates?.install())
ipcMain.handle('weekly:refresh', () => weekly.refresh(true))
ipcMain.handle('weekly:settings', (_, change: Partial<Settings>) => {
  weekly.changeSettings(change)
  if (change.appearance) useAppearance()
})
ipcMain.handle('people:follow', (_, person: Person) => weekly.follow(person))
ipcMain.handle('people:orcid', (_, person: Person) => searchOrcid(person))
ipcMain.handle('weekly:api-key', (_, key: string) => weekly.setApiKey(key))
ipcMain.handle('weekly:test-key', (_, key: string) => weekly.testApiKey(key))
ipcMain.handle('weekly:count-topic', (_, source: TopicCount, topic: TopicGroup) => weekly.countTopic(source, topic))
ipcMain.handle('weekly:preview-email', (_, wording: Wording) => weekly.previewEmail(wording))
ipcMain.handle('widgets:rewrite', () => widgets?.rewriteSummaries())
ipcMain.handle('backup:list', () => backups.list())
ipcMain.handle('backup:restore', async (event, id: string) => {
  const window = windowOf(event), item = (await backups.list()).find((b) => b.id === id)
  if (!item) return
  const { response } = await ask(window, {
    type: 'warning', message: `Go back to ${new Date(item.savedAt).toLocaleString()}?`, buttons: ['Restore', 'Cancel'], defaultId: 1, cancelId: 1,
    detail: `Collections, labels, the reading list, Come back later, Dismissed and settings become what they were${item.here ? '' : ` on “${item.name}”`} (${papers(item.papers)}). What you have now is kept as a backup, so you can go back to it. PDFs and notes don’t change.${sync.on ? '\n\nSync is on, so your other devices change too.' : ''}`,
  })
  if (response === 0) await attempt(window, 'Couldn’t restore the backup', () => backups.restore(id))
})
const papers = (count: number) => `${count} ${count === 1 ? 'paper' : 'papers'}`
ipcMain.handle('sync:turn', (_, on: boolean) => sync.turn(on))
ipcMain.handle('sync:forget', (event, id: string) => attempt(windowOf(event), 'Couldn’t forget the device', () => sync.forget(id)))
ipcMain.handle('weekly:dismiss', (_, id: string) => weekly.toggleDismissed(id))
ipcMain.handle('weekly:later', (_, id: string) => weekly.toggleLater(id))
ipcMain.handle('weekly:restore', (_, id: string) => weekly.restore(id))
ipcMain.handle('weekly:open', (_, id: string) => { const paper = weekly.paper(id); if (paper) openReader({ paper }) })
ipcMain.handle('citations:copy', async (_, ids: string[], format: CitationFormat) => {
  const found = await citationsOf(ids)
  const { text, html, rtf } = writeCitations(found, format)
  // Word processors take the one with italics.
  await clipboard.write([new ClipboardItem({ 'text/plain': text, ...(html && rtf && { 'text/html': html, 'text/rtf': rtf }) })])
  return found.length
})
/** Returns the name of the file saved. */
ipcMain.handle('citations:save', async (event, ids: string[], format: CitationFormat) => {
  const window = windowOf(event)
  const { text, rtf } = writeCitations(await citationsOf(ids), format)
  const { extension } = FORMATS[format]
  const name = `${ids.length === 1 ? 'citation' : 'citations'}.${extension}`
  const start = join(library.folder && !library.missing ? join(library.folder.path, 'Citations') : app.getPath('documents'), name)
  const { filePath } = await dialog.showSaveDialog(window, { defaultPath: start, filters: [{ name: FORMATS[format].short, extensions: [extension] }] })
  if (!filePath) return undefined
  let saved: string | undefined
  await attempt(window, 'Couldn’t save the citations', async () => {
    // The app's own records, which a CSL-JSON export could be saved over.
    if (library.folder && filePath.toLowerCase() === join(library.folder.path, 'Citations', 'citations.json').toLowerCase()) throw new Error('Weekly Papers keeps its own records in that file. Choose another name.')
    await replaceFile(filePath, Buffer.from(isStyle(format) ? rtf! : text))
    saved = basename(filePath)
  })
  return saved
})
const citationsOf = (ids: string[]) => citations.of(ids.flatMap((id) => weekly.paper(id) ?? []))
ipcMain.handle('weekly:doi', (_, id: string) => { const paper = weekly.paper(id); if (paper) return openSite(doiURL(paper)) })
/** Opens the issue's page, where "Download full issue" is, through the library if there is one. */
ipcMain.handle('full-issue:get', async () => {
  await openSite(proxied(weekly.cellIssue?.tocPageURL ?? 'https://www.cell.com/cell/current', weekly.proxyPrefix))
  fullIssues.watch()
})
ipcMain.handle('full-issue:stop', () => fullIssues.stop())
/** Made if it isn't there yet, as in the Swift app. "fetched" is where PDFs for reading are. */
ipcMain.handle('folder:show', async (_, which: 'Papers' | 'Collections' | 'fetched') => {
  if (which !== 'fetched' && (!library.folder || library.missing)) return
  const path = which === 'fetched' ? join(app.getPath('userData'), 'Fetched PDFs') : join(library.folder!.path, which)
  await mkdir(path, { recursive: true })
  await shell.openPath(path)
})
ipcMain.handle('browser:copy-bookmark', () => clipboard.writeText(BOOKMARK))
ipcMain.handle('full-issue:show', () => shell.openPath(fullIssues.folder))
ipcMain.handle('full-issue:delete', async (event) => {
  if (await confirm(windowOf(event), 'Delete the full issues now?', 'Papers you’ve opened from them or saved stay. The others have to be downloaded again.', 'Delete')) await fullIssues.deleteAll()
})
/** Windows refuses to open longer ones. */
const LONGEST_LINK = process.platform === 'win32' ? 2000 : undefined
ipcMain.handle('weekly:email', (event, id: string) => {
  const paper = weekly.paper(id)
  if (paper) return attempt(windowOf(event), 'Couldn’t start an email', () => shell.openExternal(weekly.emailURL(paper, LONGEST_LINK)))
})
ipcMain.handle('weekly:show-file', (_, id: string) => {
  const paper = weekly.paper(id), copy = paper && (library.copyOf(paper) ?? paper)
  if (copy && library.isSaved(copy)) shell.showItemInFolder(library.folder!.file(copy))
})
ipcMain.handle('weekly:sign-in', (_, through: 'library' | 'institution') => {
  const url = through === 'library' ? proxied('https://www.nature.com/nature', weekly.proxyPrefix) : 'https://wayf.springernature.com/?redirect_uri=https%3A%2F%2Fwww.nature.com%2Fnature'
  publishers.openSignIn(url, (window, reason) => void ask(window, { type: 'error', message: 'This page couldn’t load', detail: reason }))
})
ipcMain.handle('weekly:forget-sign-in', () => publishers.forget())
ipcMain.handle('weekly:menu', (event, id: string) => {
  const paper = weekly.paper(id)
  if (paper) paperMenu(paper, windowOf(event)).popup({ window: windowOf(event) })
})
ipcMain.handle('run', (_, command: Command) => run(command))
ipcMain.handle('weekly:springer-site', () => shell.openExternal('https://dev.springernature.com/'))

ipcMain.handle('library:collect', async (event, id: string) => {
  const paper = weekly.paper(id)
  if (!paper) return
  const copy = library.copyOf(paper)
  if (!copy) return library.add(paper)
  const files = [...(library.isSaved(copy) ? ['its PDF'] : []), ...(await library.folder?.hasSupplements(copy) ? ['its supplementary files'] : [])]
  if (files.length && !await confirm(windowOf(event), 'Remove from Collections?', `Its labels will be removed, and ${files.join(' and ')} will go to the ${TRASH}.`, 'Remove')) return
  await attempt(windowOf(event), 'Couldn’t remove the paper', () => library.remove(copy))
})
ipcMain.handle('library:label', (_, id: string, label: string, on: boolean) => { const paper = weekly.paper(id); if (paper) library.setLabel(paper, label, on) })
ipcMain.handle('library:rename-label', (_, label: string, name: string) => library.renameLabel(label, name))
ipcMain.handle('library:delete-label', async (event, label: string) => {
  if (await confirm(windowOf(event), `Delete the label “${label}”?`, 'It’s taken off every paper, with any labels inside it. The papers and their PDFs stay.', 'Delete')) library.deleteLabel(label)
})
/** ids: the papers in the list now. */
ipcMain.handle('library:export-menu', (event, ids: string[], name: string) => zips.menu(windowOf(event), ids.flatMap((id) => library.collection.papers.find((p) => p.id === id) ?? []), name).popup({ window: windowOf(event) }))
ipcMain.handle('library:export-label', (event, label: string) => zips.label(windowOf(event), label))
ipcMain.handle('library:remove', (_, id: string) => library.toggleRemoving(id))
ipcMain.handle('library:list', (_, id: string) => library.toggleListed(id))
ipcMain.handle('library:read', (_, id: string) => library.toggleRead(id))
ipcMain.handle('library:move', (_, id: string, before?: string) => library.moveUnread(id, before))

// MARK: A paper's files

/** The paper, as Collections has it. */
function fileOwner(id: string): Paper {
  const paper = weekly.paper(id)
  if (!paper) throw new Error('that paper isn’t listed any more')
  return library.copyOf(paper) ?? paper
}

const showInFolder = process.platform === 'darwin' ? 'Show in Finder' : 'Show in Folder'

async function chooseSupplements(paper: Paper, window: BrowserWindow) {
  if (!library.folder && !await chooseFolder(window)) return
  // Windows and Linux let you choose files or folders, not both.
  const { filePaths } = await dialog.showOpenDialog(window, {
    message: `Choose the supplementary files for “${plainTitle(paper)}”. They’re copied into Papers/${basename(library.folder!.supplementFolder(paper))}.`,
    buttonLabel: 'Add', properties: ['openFile', 'multiSelections', ...(process.platform === 'darwin' ? ['openDirectory' as const] : [])],
  })
  if (filePaths.length) await attempt(window, 'Couldn’t add the files', () => library.addSupplements(paper, filePaths))
}

async function openSupplement(paper: Paper, name: string) {
  const path = library.folder!.supplement(paper, name), file = library.supplements(paper).find((f) => f.name === name)!
  if (opensHere(file)) return openReader({ paper, path })
  const problem = await shell.openPath(path)
  if (problem) throw new Error(problem)
}

const supplementItems = (paper: Paper, window: BrowserWindow): MenuItemConstructorOptions[] => [
  { label: 'Add Supplementary Files…', click: () => void chooseSupplements(paper, window) },
  ...(library.supplements(paper).length ? [{ label: `Show Supplementary Files in ${process.platform === 'darwin' ? 'Finder' : 'Folder'}`, click: () => void shell.openPath(library.folder!.supplementFolder(paper)) }] : []),
]

ipcMain.handle('files:open', (event, id: string, name: string) => attempt(windowOf(event), 'Couldn’t open the file', () => openSupplement(fileOwner(id), name)))
ipcMain.handle('files:add', (event, id: string) => chooseSupplements(fileOwner(id), windowOf(event)))
ipcMain.handle('files:show-all', async (_, id: string) => { await shell.openPath(library.folder!.supplementFolder(fileOwner(id))) })
ipcMain.handle('files:menu', (event, id: string) => Menu.buildFromTemplate(supplementItems(fileOwner(id), windowOf(event))).popup({ window: windowOf(event) }))
/** The main PDF's name and size. */
ipcMain.handle('files:main', async (_, id: string) => {
  const paper = fileOwner(id)
  if (!library.isSaved(paper)) return undefined
  const path = library.folder!.file(paper)
  return { name: basename(path), size: await stat(path).then((s) => s.size, () => undefined) }
})
/** name: the supplementary PDF to make the main one, or undefined to make the main one supplementary. */
ipcMain.handle('files:set-main', (event, id: string, name?: string) => attempt(windowOf(event), 'Couldn’t change the files', () => library.setMain(fileOwner(id), name, moveReaders)))
/** name: undefined for the main PDF. */
ipcMain.handle('files:remove', (event, id: string, name?: string) => attempt(windowOf(event), `Couldn’t move the file to the ${TRASH}`, () => name === undefined ? library.unsave(fileOwner(id)) : library.removeSupplement(fileOwner(id), name)))
ipcMain.handle('files:show', (_, id: string, name?: string) => shell.showItemInFolder(name === undefined ? library.folder!.file(fileOwner(id)) : library.folder!.supplement(fileOwner(id), name)))

/** Files dropped on a row. Returns them when it's not clear what they are. */
ipcMain.handle('files:drop', async (event, id: string, paths: string[]) => {
  const paper = fileOwner(id), window = windowOf(event), hasMain = library.isSaved(paper)
  const files = paths.filter((p) => p && !library.folder?.isOwn(paper, p))
  let drop
  if (files.length === 1 && hasMain) await attempt(window, 'Couldn’t add the file', () => library.addSupplements(paper, files))
  else if (files.length) await attempt(window, 'Couldn’t read the files', async () => { drop = await drops.take(paper, hasMain, files) })
  return drop
})
ipcMain.handle('files:drop-read', (_, id: string, index: number) => drops.read(id, index))
ipcMain.handle('files:drop-looks', (_, id: string, about: PdfAbout) => drops.looksLikeMain(id, about))
ipcMain.handle('files:drop-cancel', (_, id: string) => drops.forget(id))
/** main: which one is the paper's PDF, if any. others: which to keep as supplementary files. */
ipcMain.handle('files:drop-save', async (event, id: string, main: number | undefined, others: number[]) => {
  const window = windowOf(event)
  if (!library.folder && !await chooseFolder(window)) return false
  let saved = false
  await attempt(window, 'Couldn’t save the files', async () => {
    const { paper, paths } = drops.of(id)
    if (main !== undefined) await library.savePdf(paper, paths[main])
    if (others.length) await library.addSupplements(paper, others.map((i) => paths[i]))
    saved = true
    await drops.forget(id)
  })
  return saved
})

// MARK: Imports

ipcMain.handle('imports:view', () => imports.view())
ipcMain.handle('imports:search', (_, fields: ImportFields) => imports.search(fields))
ipcMain.handle('imports:clear-search', () => imports.clearSearch())
ipcMain.handle('imports:choose', async (event) => imports.list(await choosePdfs(windowOf(event), true)))
ipcMain.handle('imports:drop', (_, paths: string[]) => imports.list(paths))
ipcMain.handle('imports:read', (_, id: string) => imports.read(id))
ipcMain.handle('imports:identify', (_, id: string, about: PdfAbout | string) => imports.identify(id, about))
ipcMain.handle('imports:add', async (event, id: string) => {
  if (!library.folder && !await chooseFolder(windowOf(event))) return false
  let added = false
  await attempt(windowOf(event), 'Couldn’t add the paper', async () => { await imports.add(id); added = true })
  return added
})
ipcMain.handle('imports:add-all', async (event) => {
  if (!library.folder && !await chooseFolder(windowOf(event))) return
  await attempt(windowOf(event), 'Some papers couldn’t be added', async () => {
    const problems = await imports.addAll()
    if (problems.length) throw new Error(problems.join('\n'))
  })
})
ipcMain.handle('imports:dismiss', async (_, id: string) => { await imports.dismiss([id]) })
ipcMain.handle('imports:clear-pdfs', async () => { await imports.clearPdfs() })
ipcMain.handle('imports:stage-chosen', async (event) => { const path = await choosePdf(windowOf(event)); return path && imports.stage(path) })
ipcMain.handle('imports:stage-dropped', (_, path: string) => imports.stage(path))
ipcMain.handle('imports:unstage', (_, id: string) => imports.unstage(id))
ipcMain.handle('imports:add-manual', async (event, draft: ManualDraft, pdf?: string) => {
  if (pdf && !library.folder && !await chooseFolder(windowOf(event))) return false
  const existing = await imports.addManual(draft, pdf)
  if (existing) void ask(windowOf(event), { type: 'info', message: 'Already in Collections', detail: `“${plainTitle(existing)}” has the same DOI, so it wasn’t added twice.` })
  return true
})
ipcMain.handle('imports:menu', (event, id: string) => {
  const paper = weekly.paper(id)
  if (!paper) return
  const [name, value] = pmidOf(paper) ? ['PMID', pmidOf(paper)!] : arxivIdOf(paper) ? ['arXiv ID', arxivIdOf(paper)!] : ['DOI', doiOf(paper)]
  Menu.buildFromTemplate([
    { label: 'Open', click: () => openReader({ paper }) },
    { label: `Open on ${pmidOf(paper) ? 'PubMed' : displayJournal(paper)}`, click: () => void openSite(pmidOf(paper) ? `https://pubmed.ncbi.nlm.nih.gov/${pmidOf(paper)}/` : articleURL(paper)) },
    { label: `Copy ${name}`, click: () => clipboard.writeText(value) },
  ]).popup({ window: windowOf(event) })
})

// MARK: From the browser

const LINKS = 'weeklypapers'
const extensionFolder = () => app.isPackaged ? join(process.resourcesPath, 'extension') : join(app.getAppPath(), 'extension')

ipcMain.handle('browser:view', () => browserAdd.view)
ipcMain.handle('browser:close', (_, id: number) => browserAdd.close(id))
ipcMain.handle('browser:add-page', () => browserAdd.addPage())
/** During development the links would go to Electron itself. */
ipcMain.handle('browser:links', () => ({ can: app.isPackaged, on: app.isPackaged && app.isDefaultProtocolClient(LINKS) }))
ipcMain.handle('browser:take-links', (_, on: boolean) => app.isPackaged && (on ? app.setAsDefaultProtocolClient(LINKS) : app.removeAsDefaultProtocolClient(LINKS)))
ipcMain.handle('browser:show-extension', () => shell.showItemInFolder(extensionFolder()))

const TRASH = process.platform === 'win32' ? 'Recycle Bin' : 'Trash'

const ask = (window: BrowserWindow | undefined, options: Electron.MessageBoxOptions) => window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options)

async function confirm(window: BrowserWindow | undefined, message: string, detail: string, button: string) {
  return (await ask(window, { type: 'warning', message, detail, buttons: [button, 'Cancel'], defaultId: 0, cancelId: 1 })).response === 0
}

async function attempt(window: BrowserWindow | undefined, problem: string, action: () => Promise<unknown>) {
  try { await action() } catch (e) { await ask(window, { type: 'error', message: problem, detail: (e as Error).message }) }
}

/** If the app's own files were gone or damaged at launch, and the folder has a backup. */
async function offerBackup() {
  const newest = await backups.rescue().catch((e) => console.error('Couldn’t look at the backup:', e))
  if (!newest) return
  const { response } = await ask(main, {
    type: 'warning', message: 'Some of the app’s files are missing or damaged', buttons: ['Restore', 'Not Now'], defaultId: 0, cancelId: 1,
    detail: `Restore your Collections, labels, reading list and settings from the backup of ${new Date(newest.savedAt).toLocaleString()} (${papers(newest.papers)})? You can also do this later, in Settings ▸ Folder.`,
  })
  if (response === 0) await attempt(main, 'Couldn’t restore the backup', () => backups.restore(newest.id))
}

/** Returns whether there's a folder now. */
async function chooseFolder(window?: BrowserWindow): Promise<boolean> {
  const options = { message: 'Choose a folder for your papers. A folder the Mac app uses works too.', buttonLabel: 'Use Folder', properties: ['openDirectory' as const, 'createDirectory' as const] }
  const path = (await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options))).filePaths[0]
  if (!path) return false
  const folder = new Folder(path)
  if (await folder.needsMacApp()) {
    await ask(window, { type: 'info', message: 'This folder is from an older version of Weekly Papers', detail: 'Open it once with the current Mac app, which rearranges it, then choose it here again.' })
    return false
  }
  await attempt(window, 'Couldn’t use the folder', async () => {
    const others = await devicesIn(folder.path, sync.device)
    // The Mac app's, or this app's from another computer or an earlier install, whichever is newer.
    const theirs = others.length ? undefined : await folder.backup(), own = others.length ? undefined : await backups.newestIn(folder.path)
    const ownIsNewer = own && !(theirs && theirs.savedAt.getTime() > own.item.savedAt)
    const backup: Backup | undefined = ownIsNewer ? { savedAt: new Date(own.item.savedAt), ...own.state, collection: { ...own.state.collection, removing: {} } } : theirs
    if (others.length && !sync.on) {
      const { response } = await ask(window, {
        type: 'question', buttons: ['Turn On Sync', 'Not Now', 'Cancel'], defaultId: 0, cancelId: 2,
        message: `Sync with ${new Intl.ListFormat(undefined).format(others)}?`,
        detail: 'This folder is already synced with another device. With sync on, Collections, labels, the reading list, Come back later, Dismissed and settings are the same on both.\n\nThe first time, the two devices’ Collections are combined. Where both have a different setting, the other device’s is kept.',
      })
      if (response === 2) return
      await library.use(folder)
      if (response === 0) await sync.turn(true)
    } else if (backup && !(ownIsNewer && own.item.here && library.folder?.path === folder.path)) {
      const { response } = await ask(window, {
        type: 'question', buttons: ['Bring In', 'Start Without', 'Cancel'], defaultId: 0, cancelId: 2,
        message: 'Bring in the Collections from this folder?',
        detail: `${ownIsNewer ? `Weekly Papers on “${own.item.name}”` : 'The Mac app'} backed up ${papers(backup.collection.papers.length)} with their labels, the reading list and settings here on ${backup.savedAt.toLocaleString()}. To keep several computers the same afterwards, turn on sync in each one’s settings.`,
      })
      if (response === 2) return
      await library.use(folder)
      if (response === 0) { library.restore(backup); weekly.bringIn(backup) }
    } else {
      await library.use(folder)
    }
    await library.tidy(weekly.current())
  })
  return library.folder === folder
}

async function savePdf(paper: Paper, window?: BrowserWindow) {
  if (!library.folder && !await chooseFolder(window)) return
  const source = await choosePdf(window)
  if (source) await attempt(window, 'Couldn’t save the PDF', () => library.savePdf(paper, source))
}

/** Straight into Papers/ if the site gives the PDF; otherwise the reader opens to get it. */
async function saveFile(paper: Paper, window: BrowserWindow) {
  if (!library.folder && !await chooseFolder(window)) return
  await attempt(window, 'Couldn’t save the PDF', async () => {
    window.setProgressBar(2)   // no telling how long
    const here = await downloads.fetch(paper).finally(() => { if (!window.isDestroyed()) window.setProgressBar(-1) })
    if (!here) return openReader({ paper })
    if (library.isSaved(paper)) return
    const from = fetched.file(paper)
    await library.savePdf(paper, from)
    await moveReaders(from, library.folder!.file(paper))
  })
}

/** Marks made from now on go into the PDF where it is now. */
async function moveReaders(from: string, to: string) {
  for (const reader of readers.values()) if (reader.file?.path === from) { await reader.moveTo(to); reader.changed() }
}

function openSite(url: string) {
  if (/^https?:/.test(url)) return shell.openExternal(url)
}

function paperMenu(paper: Paper, window: BrowserWindow): Menu {
  const copy = library.copyOf(paper) ?? paper
  const saved = library.isSaved(copy)
  const direct = downloads.has(copy) || !opensInBrowser(copy)
  const { type: current, chosen } = weekly.typeOf(paper)
  const types = CONTENT_TYPES.map((type) => ({
    label: TYPE_TITLES[type].title, type: 'radio' as const, checked: type === current, click: () => weekly.reassign(paper, type),
  }))
  return Menu.buildFromTemplate([
    { label: 'Open PDF', click: () => openReader({ paper }) },
    { label: 'Open in Browser', click: () => void openSite(articleURL(paper)) },
    { label: 'Copy Link', click: () => clipboard.writeText(articleURL(paper)) },
    { type: 'separator' },
    ...(saved ? [] : [{ label: direct ? 'Save File' : 'Save File…', click: () => direct ? void saveFile(copy, window) : openReader({ paper }) }]),
    saved
      ? { label: showInFolder, click: () => shell.showItemInFolder(library.folder!.file(copy)) }
      : { label: 'Save a Downloaded PDF…', click: () => void savePdf(copy, window) },
    ...(saved ? [{ label: `Move PDF to ${TRASH}`, click: async () => {
      if (await confirm(window, `Move the PDF to the ${TRASH}?`, 'The paper stays in Collections with its labels.', 'Move')) await attempt(window, 'Couldn’t move the PDF', () => library.unsave(copy))
    } }] : []),
    { type: 'separator' },
    { label: 'Manage Files…', click: () => window.webContents.send('manage-files', paper.id) },
    ...supplementItems(copy, window),
    { type: 'separator' },
    { label: 'Reassign', submenu: [
      ...types,
      ...(chosen ? [{ type: 'separator' as const }, { label: 'Automatic', click: () => weekly.reassign(paper, null) }] : []),
    ] },
  ])
}

/** Changes often come in bursts, so the windows are told at most once every 50 ms. */
function sendChanges() {
  let waiting = false, papers: Paper[] | undefined, folder: Folder | undefined
  weekly.onChange = publishers.onChange = downloads.onChange = sync.onChange = backups.onChange = zips.onChange = fullIssues.onChange = () => {
    sync.changed()
    backups.changed()
    widgets?.changed()
    if (library.collection.papers !== papers || library.folder !== folder) {
      ({ folder, collection: { papers } } = library)
      citations.changed()
    }
    if (waiting) return
    waiting = true
    setTimeout(() => {
      waiting = false
      showStyle()
      showView()
      main?.webContents.send('imports', imports.view())
      main?.webContents.send('browser-add', browserAdd.view)
      for (const reader of readers.values()) reader.changed()
    }, 50)
  }
}

/** Ticks the chosen style in the Citations menu. */
function showStyle() {
  const item = Menu.getApplicationMenu()?.getMenuItemById(styleItem(weekly.citationStyle))
  if (item) item.checked = true
}

/** Works it out again only when what it's made from is replaced. */
function memo<A, B>(make: (from: A) => B): (from: A) => B {
  let last: { from: A; made: B } | undefined
  return (from) => (last?.from === from ? last : last = { from, made: make(from) }).made
}

// MARK: Starting and quitting

function start() {
  protocol.handle('app', async (request) => {
    // URL parsing resolves "..", so the path can't leave the folder.
    const path = decodeURIComponent(new URL(request.url).pathname)
    if (path.startsWith(NOTE_PICTURE)) {
      const picture = await notes.picture(path.slice(NOTE_PICTURE.length))
      return picture ? net.fetch(pathToFileURL(picture).href) : new Response(null, { status: 404 })
    }
    if (path === '/new-york.ttf') return process.platform === 'darwin' ? net.fetch(pathToFileURL(NEW_YORK).href).catch(() => new Response(null, { status: 404 })) : new Response(null, { status: 404 })
    const file = await net.fetch(pathToFileURL(join(rendererFolder, path)).href)
    const headers = new Headers(file.headers)
    headers.set('Content-Security-Policy', CONTENT_POLICY)
    return new Response(file.body, { headers })
  })
  setFetch((url, init) => net.fetch(url, init))

  const stored = <T extends object>(name: string) => new JsonFile<T>(join(app.getPath('userData'), name))
  library = new Library({ folder: stored('folder.json'), collection: stored('collection.json'), reading: stored('reading-list.json') }, (path) => shell.trashItem(path))
  weekly = new Weekly({ settings: stored('settings.json'), data: stored('weekly.json'), triage: stored('triage.json'), people: stored('people.json') }, new Secret(stored('keys.json'), 'springerKey'), library)
  useAppearance()   // before the first window, so it doesn't flash
  const computer = hostname().replace(/\.local$/, '')
  sync = new Sync({ sync: stored('sync.json'), ledger: stored('sync-ledger.json') }, library, weekly, computer, (path) => shell.trashItem(path))
  backups = new Backups(library, weekly, sync.device, computer)
  fetched = new Fetched(join(app.getPath('userData'), 'Fetched PDFs'))
  publishers = new Publishers(new Secret(stored('sign-in.json'), 'cookies'))
  downloads = new Downloads(fetched, publishers, () => weekly.proxyPrefix, () => weekly.wanted())
  const none: Paper[] = []
  const earlier = memo((papers: Paper[]) => papers.filter((p) => p.journal === 'cell'))
  fullIssues = new FullIssues(join(app.getPath('userData'), 'Full issues'), () => app.getPath('downloads'), () => ({ issue: weekly.cellIssue?.papers ?? none, others: earlier(library.collection.papers) }), (path) => shell.trashItem(path))
  fullIssues.onArrived = () => { for (const reader of readers.values()) reader.fullIssueArrived() }
  downloads.fullIssue = (p) => fullIssues.file(p)
  weekly.onReady = () => void downloads.start()
  drops = new Drops(app.getPath('temp'))
  notes = new Notes(library, () => weekly.known(), (path) => shell.trashItem(path))
  notes.onSaved = (...saved) => tell('notes:saved', ...saved)
  notes.onRenamed = (...names) => tell('notes:renamed', ...names)
  notes.onChange = () => tell('notes:changed')
  library.noteSummary = notes.summary
  citations = new Citations(library)
  imports = new Imports(join(app.getPath('userData'), 'Importing'), library, fetched)
  imports.onChange = () => weekly.onChange()
  imports.onMoved = moveReaders
  weekly.others = imports.papers
  browserAdd = new BrowserAdd(library)
  browserAdd.onChange = () => weekly.onChange()
  const helper = widgetHelper()
  if (helper) {
    widgets = new Widgets(helper, stored('widgets.json'), library, weekly)
    widgets.onChange = showView
  }
  if (canUpdate()) {
    updates = new Updates()
    updates.onChange = showView
    updates.start()
  }
  zips = new ZipExport(library)
  sendChanges()

  Menu.setApplicationMenu(createMenu((command) => void run(command), (style) => weekly.changeSettings({ defaultCitationStyle: style }), !!updates))
  showStyle()
  citations.changed()
  const pdf = pdfArgument(process.argv), link = waitingLink ?? linkArgument(process.argv)
  if (link) openLink(link)
  else if (pdf) openReader({ path: pdf })
  else showMain()

  sync.start()
  if (!sync.on) void offerBackup()   // sync brings back what's lost by itself
  backups.changed()
  const check = () => {
    void weekly.refresh(false)
    fullIssues.look().catch((e) => console.error('Couldn’t look at the full issues:', e))
    fetched.cleanUp(new Set([...readers.values()].flatMap((r) => r.file?.path ?? []))).catch((e) => console.error('Couldn’t clean up fetched PDFs:', e))
  }
  check()
  const tidy = () => {
    void library.tidy(weekly.current())
    notes.list().then(notes.onChange).catch((e) => console.error('Couldn’t read the notes:', e))   // for the summaries, and edits made in Obsidian
  }
  tidy()
  app.on('browser-window-focus', tidy)   // PDFs may have come or gone
  setInterval(check, CHECK_EVERY)
  powerMonitor.on('resume', check)
}

// Two copies of the app would overwrite each other's files.
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', (_, args) => {
    const pdf = pdfArgument(args), link = linkArgument(args)
    if (link) openLink(link)
    else if (pdf) openReader({ path: pdf })
    else showMain()
  })
  app.on('open-url', (event, link) => { event.preventDefault(); openLink(link) })   // on a Mac
  app.on('window-all-closed', () => { if (!updates?.restarting) app.quit() })
  app.on('will-quit', (event) => {
    if (!weekly) return
    event.preventDefault()
    // Every window is closed by now. Quitting again from here would hang.
    // A cloud drive may be slow to answer. What isn't shared now is next time.
    void Promise.race([Promise.all([sync.finish(), backups.finish(), widgets?.finish()]), sleep(5000)]).then(() => Promise.all([zips.stop(), drops.forgetAll(), weekly.saved(), publishers.saved(), notes.saved(), citations.saved()])).finally(() => app.exit())
  })
  void app.whenReady().then(start)
} else {
  app.quit()
}
