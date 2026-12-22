import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeTheme, net, powerMonitor, protocol, shell, type IpcMainInvokeEvent, type MenuItemConstructorOptions, type WebContents } from 'electron'
import { hostname } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { setFetch } from '../core/http'
import { linkArgument, readLink } from '../core/browserAdd'
import type { Person } from '../core/people'
import { searchOrcid } from '../core/peopleSearch'
import { FORMATS, isStyle, writeCitations, type CitationFormat } from '../core/citations'
import { articleURL, arxivIdOf, CONTENT_TYPES, displayJournal, doiOf, doiURL, plainTitle, pmidOf, TYPE_TITLES, type Paper } from '../core/papers'
import type { Wording } from '../core/email'
import type { ImportFields, ManualDraft } from '../core/imports'
import { opensInBrowser, proxied } from '../core/pdfs'
import type { Settings } from '../core/settings'
import type { TopicGroup } from '../core/topics'
import type { PdfAbout } from '../pdf/types'
import { BrowserAdd } from './browserAdd'
import { Downloads } from './downloads'
import { Folder } from './folder'
import { Fetched } from './fetched'
import { replaceFile } from './files'
import { createMenu, styleItem, type Command } from './menu'
import { Citations } from './citations'
import { Imports } from './imports'
import { Library } from './library'
import { Notes } from './notes'
import { Publishers } from './publishers'
import { Reader } from './reader'
import { Secret } from './secrets'
import { JsonFile } from './store'
import { devicesIn, Sync } from './sync'
import { widgetHelper, Widgets } from './widgets'
import { Weekly, type TopicCount, type View } from './weekly'

const PDF_FILTER = [{ name: 'PDF', extensions: ['pdf'] }]
const CONTENT_POLICY = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'"
/** Pictures in notes: app://weeklypapers/note-picture/<as written in the note> */
const NOTE_PICTURE = '/note-picture/'
const CHECK_EVERY = 15 * 60_000
const rendererFolder = join(import.meta.dirname, '../renderer')

let main: BrowserWindow | undefined
let weekly: Weekly
let library: Library
let sync: Sync
let widgets: Widgets | undefined
let notes: Notes
let fetched: Fetched
let downloads: Downloads
let publishers: Publishers
let citations: Citations
let imports: Imports
let browserAdd: BrowserAdd
/** A link that came while the app was starting. */
let waitingLink: string | undefined
const readers = new Map<WebContents, Reader>()

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

// MARK: Windows

function openWindow(page: '' | '?reader', width: number): BrowserWindow {
  const window = new BrowserWindow({
    width,
    height: 900,
    minWidth: 760,
    minHeight: 400,
    // On a Mac the page's own toolbar is the title bar.
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 18, y: 19 } } : {}),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1A1D24' : '#F7F8FA',
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  void window.loadURL((process.env.ELECTRON_RENDERER_URL ?? 'app://weeklypapers/index.html') + page)
  return window
}

function showMain() {
  if (main) {
    if (main.isMinimized()) main.restore()
    main.focus()
    return
  }
  main = openWindow('', 1200)
  main.on('closed', () => { main = undefined })
}

/** For a paper, or for any PDF. */
function openReader(what: { paper: Paper } | { path: string }) {
  const already = [...readers.values()].find((r) => 'path' in what ? r.file?.path === what.path : r.paper?.id === (library.copyOf(what.paper) ?? what.paper).id)
  if (already) {
    if (already.window.isMinimized()) already.window.restore()
    return already.window.focus()
  }
  const window = openWindow('?reader', 1200)
  const { webContents } = window
  const sources = { library, fetched, downloads, publishers, proxyPrefix: () => weekly.proxyPrefix, typeLabel: weekly.labelOf }
  readers.set(webContents, 'path' in what ? new Reader(window, sources, undefined, what.path) : new Reader(window, sources, what.paper))
  webContents.on('destroyed', () => readers.delete(webContents))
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
  if (command === 'weekly') showMain()
  else if (command === 'folder') await chooseFolder(window)
  else if (command === 'refresh') void weekly.refresh(true)
  else if (command === 'settings') {
    showMain()
    sendWhenLoaded(command)
  }
  else if (command === 'open') {
    const path = await choosePdf(window)
    if (path) openReader({ path })
  }
  else if (window && readers.has(window.webContents)) window.webContents.send('command', command)
  else if (command === 'notes') {
    showMain()
    sendWhenLoaded(command)
  }
  else if (command === 'find' || command === 'undo' || command === 'redo') window?.webContents.send('command', command)
  else if (window && command in ZOOM) window.webContents.zoomLevel = command === 'fit' ? 0 : window.webContents.zoomLevel + ZOOM[command as keyof typeof ZOOM]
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
  if (reader.paper && !reader.file) await reader.use(path)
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

async function addPictures(window: BrowserWindow, sources: (string | Uint8Array)[]): Promise<string[]> {
  const names: string[] = []
  for (const source of sources) await attempt(window, 'Couldn’t add the picture', async () => { names.push(await notes.addPicture(source)) })
  return names
}

// MARK: Weekly

const view = (): View => ({ ...weekly.view(publishers.savedAt), downloading: downloads.left, sync: sync.view(), widgets: widgets?.view() })

ipcMain.handle('weekly:view', () => view())
ipcMain.handle('weekly:refresh', () => weekly.refresh(true))
ipcMain.handle('weekly:settings', (_, change: Partial<Settings>) => weekly.changeSettings(change))
ipcMain.handle('people:follow', (_, person: Person) => weekly.follow(person))
ipcMain.handle('people:orcid', (_, person: Person) => searchOrcid(person))
ipcMain.handle('weekly:api-key', (_, key: string) => weekly.setApiKey(key))
ipcMain.handle('weekly:test-key', (_, key: string) => weekly.testApiKey(key))
ipcMain.handle('weekly:count-topic', (_, source: TopicCount, topic: TopicGroup) => weekly.countTopic(source, topic))
ipcMain.handle('weekly:preview-email', (_, wording: Wording) => weekly.previewEmail(wording))
ipcMain.handle('widgets:rewrite', () => widgets?.rewriteSummaries())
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
ipcMain.handle('library:remove', (_, id: string) => library.toggleRemoving(id))
ipcMain.handle('library:list', (_, id: string) => library.toggleListed(id))
ipcMain.handle('library:read', (_, id: string) => library.toggleRead(id))
ipcMain.handle('library:move', (_, id: string, before?: string) => library.moveUnread(id, before))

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
    const backup = others.length ? undefined : await folder.backup()
    if (others.length && !sync.on) {
      const { response } = await ask(window, {
        type: 'question', buttons: ['Turn On Sync', 'Not Now', 'Cancel'], defaultId: 0, cancelId: 2,
        message: `Sync with ${new Intl.ListFormat(undefined).format(others)}?`,
        detail: 'This folder is already synced with another device. With sync on, Collections, labels, the reading list, Come back later, Dismissed and settings are the same on both.\n\nThe first time, the two devices’ Collections are combined. Where both have a different setting, the other device’s is kept.',
      })
      if (response === 2) return
      await library.use(folder)
      if (response === 0) await sync.turn(true)
    } else if (backup) {
      const { response } = await ask(window, {
        type: 'question', buttons: ['Bring In', 'Start Without', 'Cancel'], defaultId: 0, cancelId: 2,
        message: 'Bring in the Collections from this folder?',
        detail: `The Mac app backed up ${backup.collection.papers.length} papers with their labels, the reading list and settings here on ${backup.savedAt.toLocaleString()}. To keep the two the same afterwards, turn on sync in both apps’ settings.`,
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

/** Marks made from now on go into the saved PDF. */
async function moveReaders(from: string, to: string) {
  for (const reader of readers.values()) if (reader.file?.path === from) { await reader.moveTo(to); reader.changed() }
}

function openSite(url: string) {
  if (/^https?:/.test(url)) return shell.openExternal(url)
}

function paperMenu(paper: Paper, window: BrowserWindow): Menu {
  const copy = library.copyOf(paper) ?? paper
  const saved = library.isSaved(copy)
  const direct = fetched.has(copy) || !opensInBrowser(copy)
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
      ? { label: process.platform === 'darwin' ? 'Show in Finder' : 'Show in Folder', click: () => shell.showItemInFolder(library.folder!.file(copy)) }
      : { label: 'Save a Downloaded PDF…', click: () => void savePdf(copy, window) },
    ...(saved ? [{ label: `Move PDF to ${TRASH}`, click: async () => {
      if (await confirm(window, `Move the PDF to the ${TRASH}?`, 'The paper stays in Collections with its labels.', 'Move')) await attempt(window, 'Couldn’t move the PDF', () => library.unsave(copy))
    } }] : []),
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
  weekly.onChange = publishers.onChange = downloads.onChange = sync.onChange = () => {
    sync.changed()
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
      main?.webContents.send('view', view())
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

// MARK: Starting and quitting

function start() {
  protocol.handle('app', async (request) => {
    // URL parsing resolves "..", so the path can't leave the folder.
    const path = decodeURIComponent(new URL(request.url).pathname)
    if (path.startsWith(NOTE_PICTURE)) {
      const picture = await notes.picture(path.slice(NOTE_PICTURE.length))
      return picture ? net.fetch(pathToFileURL(picture).href) : new Response(null, { status: 404 })
    }
    const file = await net.fetch(pathToFileURL(join(rendererFolder, path)).href)
    const headers = new Headers(file.headers)
    headers.set('Content-Security-Policy', CONTENT_POLICY)
    return new Response(file.body, { headers })
  })
  setFetch((url, init) => net.fetch(url, init))

  const stored = <T extends object>(name: string) => new JsonFile<T>(join(app.getPath('userData'), name))
  library = new Library({ folder: stored('folder.json'), collection: stored('collection.json'), reading: stored('reading-list.json') }, (path) => shell.trashItem(path))
  weekly = new Weekly({ settings: stored('settings.json'), data: stored('weekly.json'), triage: stored('triage.json'), people: stored('people.json') }, new Secret(stored('keys.json'), 'springerKey'), library)
  sync = new Sync({ sync: stored('sync.json'), ledger: stored('sync-ledger.json') }, library, weekly, hostname().replace(/\.local$/, ''), (path) => shell.trashItem(path))
  fetched = new Fetched(join(app.getPath('userData'), 'Fetched PDFs'))
  publishers = new Publishers(new Secret(stored('sign-in.json'), 'cookies'))
  downloads = new Downloads(fetched, publishers, () => weekly.proxyPrefix, () => weekly.wanted())
  weekly.onReady = () => void downloads.start()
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
    widgets.onChange = () => main?.webContents.send('view', view())
  }
  sendChanges()

  Menu.setApplicationMenu(createMenu((command) => void run(command), (style) => weekly.changeSettings({ defaultCitationStyle: style })))
  showStyle()
  citations.changed()
  const pdf = pdfArgument(process.argv), link = waitingLink ?? linkArgument(process.argv)
  if (link) openLink(link)
  else if (pdf) openReader({ path: pdf })
  else showMain()

  sync.start()
  const check = () => {
    void weekly.refresh(false)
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
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', (event) => {
    if (!weekly) return
    event.preventDefault()
    // Every window is closed by now. Quitting again from here would hang.
    // A cloud drive may be slow to answer. What isn't shared now is next time.
    void Promise.race([Promise.all([sync.finish(), widgets?.finish()]), sleep(5000)]).then(() => Promise.all([weekly.saved(), publishers.saved(), notes.saved(), citations.saved()])).finally(() => app.exit())
  })
  void app.whenReady().then(start)
} else {
  app.quit()
}
