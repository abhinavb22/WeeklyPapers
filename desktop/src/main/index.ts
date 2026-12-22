import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, net, powerMonitor, protocol, shell, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setFetch } from '../core/http'
import { articleURL, CONTENT_TYPES, TYPE_TITLES, type Paper } from '../core/papers'
import type { Settings } from '../core/settings'
import { Folder } from './folder'
import { PdfFile, replaceFile, type OpenedPdf } from './files'
import { createMenu, type Command } from './menu'
import { Library } from './library'
import { ApiKey } from './secrets'
import { JsonFile } from './store'
import { Weekly } from './weekly'

const PDF_FILTER = [{ name: 'PDF', extensions: ['pdf'] }]
const CONTENT_POLICY = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'"
const CHECK_EVERY = 15 * 60_000
const rendererFolder = join(import.meta.dirname, '../renderer')

let main: BrowserWindow | undefined
let weekly: Weekly
let library: Library
/** The PDF each reader window shows. */
const readers = new Map<WebContents, PdfFile>()

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

// MARK: Windows

function openWindow(page: '' | '?reader', width: number): BrowserWindow {
  const window = new BrowserWindow({
    width,
    height: 900,
    minWidth: 640,
    minHeight: 400,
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

function openReader(path: string) {
  const already = [...readers].find(([, file]) => file.path === path)?.[0]
  if (already) return BrowserWindow.fromWebContents(already)?.focus()
  const { webContents } = openWindow('?reader', 1100)
  readers.set(webContents, new PdfFile(path))
  webContents.on('destroyed', () => readers.delete(webContents))
}

const pdfArgument = (args: string[]) => args.slice(1).find((a) => a.toLowerCase().endsWith('.pdf'))

async function choosePdf(window?: BrowserWindow): Promise<string | undefined> {
  const options = { filters: PDF_FILTER, properties: ['openFile' as const] }
  return (await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options))).filePaths[0]
}

async function run(command: Command) {
  const window = BrowserWindow.getFocusedWindow() ?? undefined
  if (command === 'weekly') showMain()
  else if (command === 'folder') await chooseFolder(window)
  else if (command === 'refresh') void weekly.refresh(true)
  else if (command === 'settings') {
    const opening = !main
    showMain()
    if (opening) main!.webContents.once('did-finish-load', () => main?.webContents.send('command', command))
    else main!.webContents.send('command', command)
  }
  else if (window && readers.has(window.webContents)) window.webContents.send('command', command)
  else if (command === 'open') {
    const path = await choosePdf(window)
    if (path) openReader(path)
  }
  else if (command === 'find') window?.webContents.send('command', command)
  else if (window && command in ZOOM) window.webContents.zoomLevel = command === 'fit' ? 0 : window.webContents.zoomLevel + ZOOM[command as keyof typeof ZOOM]
}

/** The weekly window zooms as a whole, like a web page. */
const ZOOM = { zoomIn: 0.5, zoomOut: -0.5, fit: 0 }

// MARK: Reader

async function openFile(reader: WebContents, path: string): Promise<OpenedPdf> {
  const next = new PdfFile(path)
  const opened = await next.read()
  readers.set(reader, next)
  return opened
}

const windowOf = (event: IpcMainInvokeEvent) => BrowserWindow.fromWebContents(event.sender)!

ipcMain.handle('pdf:initial', (event) => openFile(event.sender, readers.get(event.sender)!.path))

ipcMain.handle('pdf:open', async (event) => {
  const path = await choosePdf(windowOf(event))
  return path ? openFile(event.sender, path) : null
})

ipcMain.handle('pdf:save', (event, bytes: Uint8Array) => readers.get(event.sender)!.write(bytes))

ipcMain.handle('pdf:save-copy', async (event, bytes: Uint8Array) => {
  const { filePath } = await dialog.showSaveDialog(windowOf(event), { defaultPath: readers.get(event.sender)!.path, filters: PDF_FILTER })
  if (!filePath) return null
  try {
    await replaceFile(filePath, bytes)
    return { ok: true, name: (await openFile(event.sender, filePath)).name }
  } catch (e) {
    return { ok: false, error: `Couldn’t save the copy: ${(e as Error).message}` }
  }
})

// MARK: Weekly

ipcMain.handle('weekly:view', () => weekly.view())
ipcMain.handle('weekly:refresh', () => weekly.refresh(true))
ipcMain.handle('weekly:settings', (_, change: Partial<Settings>) => weekly.changeSettings(change))
ipcMain.handle('weekly:api-key', (_, key: string) => weekly.setApiKey(key))
ipcMain.handle('weekly:dismiss', (_, id: string) => weekly.toggleDismissed(id))
ipcMain.handle('weekly:later', (_, id: string) => weekly.toggleLater(id))
ipcMain.handle('weekly:restore', (_, id: string) => weekly.restore(id))
ipcMain.handle('weekly:open', (_, id: string) => openPaper(weekly.paper(id)))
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
  if (await confirm(windowOf(event), `Delete the label “${label.replaceAll(':', ' › ')}”?`, 'It’s taken off every paper, with any labels inside it. The papers and their PDFs stay.', 'Delete')) library.deleteLabel(label)
})
ipcMain.handle('library:remove', (_, id: string) => library.toggleRemoving(id))
ipcMain.handle('library:list', (_, id: string) => library.toggleListed(id))
ipcMain.handle('library:read', (_, id: string) => library.toggleRead(id))
ipcMain.handle('library:move', (_, id: string, before?: string) => library.moveUnread(id, before))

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
    const backup = await folder.backup()
    if (backup) {
      const { response } = await ask(window, {
        type: 'question', buttons: ['Bring In', 'Start Without', 'Cancel'], defaultId: 0, cancelId: 2,
        message: 'Bring in the Collections from this folder?',
        detail: `The Mac app backed up ${backup.collection.papers.length} papers with their labels, the reading list and settings here on ${backup.savedAt.toLocaleString()}. Changes you make here afterwards don’t reach the Mac app yet.`,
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

function openPaper(paper?: Paper) {
  const copy = paper && (library.copyOf(paper) ?? paper)
  if (copy && library.isSaved(copy)) return openReader(library.folder!.file(copy))
  return openPage(paper)
}

function openPage(paper?: Paper) {
  const url = paper && articleURL(paper)
  if (url && /^https?:/.test(url)) return shell.openExternal(url)
}

function paperMenu(paper: Paper, window: BrowserWindow): Menu {
  const copy = library.copyOf(paper) ?? paper
  const saved = library.isSaved(copy)
  const { type: current, chosen } = weekly.typeOf(paper)
  const types = CONTENT_TYPES.map((type) => ({
    label: TYPE_TITLES[type].title, type: 'radio' as const, checked: type === current, click: () => weekly.reassign(paper, type),
  }))
  return Menu.buildFromTemplate([
    ...(saved ? [{ label: 'Open PDF', click: () => void openPaper(paper) }] : []),
    { label: 'Open in Browser', click: () => void openPage(paper) },
    { label: 'Copy Link', click: () => clipboard.writeText(articleURL(paper)) },
    { type: 'separator' },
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

/** Changes often come in bursts, so the window is told at most once every 50 ms. */
function sendChanges() {
  let waiting = false
  weekly.onChange = () => {
    if (waiting) return
    waiting = true
    setTimeout(() => { waiting = false; main?.webContents.send('view', weekly.view()) }, 50)
  }
}

// MARK: Starting and quitting

function start() {
  protocol.handle('app', async (request) => {
    // URL parsing resolves "..", so the path can't leave the folder.
    const path = decodeURIComponent(new URL(request.url).pathname)
    const file = await net.fetch(pathToFileURL(join(rendererFolder, path)).href)
    const headers = new Headers(file.headers)
    headers.set('Content-Security-Policy', CONTENT_POLICY)
    return new Response(file.body, { headers })
  })
  setFetch((url, init) => net.fetch(url, init))

  const stored = <T extends object>(name: string) => new JsonFile<T>(join(app.getPath('userData'), name))
  library = new Library({ folder: stored('folder.json'), collection: stored('collection.json'), reading: stored('reading-list.json') }, (path) => shell.trashItem(path))
  weekly = new Weekly({ settings: stored('settings.json'), data: stored('weekly.json'), triage: stored('triage.json') }, new ApiKey(stored('keys.json')), library)
  sendChanges()

  Menu.setApplicationMenu(createMenu((command) => void run(command)))
  const pdf = pdfArgument(process.argv)
  if (pdf) openReader(pdf)
  else showMain()

  const check = () => void weekly.refresh(false)
  check()
  const tidy = () => void library.tidy(weekly.current())
  tidy()
  app.on('browser-window-focus', tidy)   // PDFs may have come or gone
  setInterval(check, CHECK_EVERY)
  powerMonitor.on('resume', check)
}

// Two copies of the app would overwrite each other's files.
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', (_, args) => {
    const pdf = pdfArgument(args)
    if (pdf) openReader(pdf)
    else showMain()
  })
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', (event) => {
    if (!weekly) return
    event.preventDefault()
    // Every window is closed by now. Quitting again from here would hang.
    void weekly.saved().finally(() => app.exit())
  })
  void app.whenReady().then(start)
} else {
  app.quit()
}
