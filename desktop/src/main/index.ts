import { app, BrowserWindow, dialog, ipcMain, net, protocol } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PdfFile, replaceFile, type OpenedPdf } from './files'

const PDF_FILTER = [{ name: 'PDF', extensions: ['pdf'] }]
const rendererFolder = join(import.meta.dirname, '../renderer')
let window: BrowserWindow
let file: PdfFile | undefined

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

async function openFile(path: string): Promise<OpenedPdf> {
  const next = new PdfFile(path)
  const opened = await next.read()
  file = next
  return opened
}

ipcMain.handle('pdf:initial', () => {
  const path = process.argv.slice(1).find((a) => a.toLowerCase().endsWith('.pdf'))
  return path ? openFile(path) : null
})

ipcMain.handle('pdf:open', async () => {
  const { filePaths } = await dialog.showOpenDialog(window, { filters: PDF_FILTER, properties: ['openFile'] })
  return filePaths[0] ? openFile(filePaths[0]) : null
})

ipcMain.handle('pdf:save', (_, bytes: Uint8Array) => file!.write(bytes))

ipcMain.handle('pdf:save-copy', async (_, bytes: Uint8Array) => {
  const { filePath } = await dialog.showSaveDialog(window, { defaultPath: file!.path, filters: PDF_FILTER })
  if (!filePath) return null
  try {
    await replaceFile(filePath, bytes)
    file = new PdfFile(filePath)
    return { ok: true, name: (await file.read()).name }
  } catch (e) {
    return { ok: false, error: `Couldn’t save the copy: ${(e as Error).message}` }
  }
})

app.whenReady().then(() => {
  protocol.handle('app', (request) => {
    // URL parsing resolves "..", so the path can't leave the folder.
    const path = decodeURIComponent(new URL(request.url).pathname)
    return net.fetch(pathToFileURL(join(rendererFolder, path)).href)
  })

  window = new BrowserWindow({
    width: 1100,
    height: 900,
    autoHideMenuBar: true,
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.loadURL(process.env.ELECTRON_RENDERER_URL ?? 'app://weeklypapers/index.html')
})

app.on('window-all-closed', () => app.quit())
