import { contextBridge, ipcRenderer } from 'electron'
import type { Command } from '../main/menu'
import type { OpenedPdf, SaveResult } from '../main/files'

const api = {
  open: (): Promise<OpenedPdf | null> => ipcRenderer.invoke('pdf:open'),
  /** The PDF named on the command line, if any. */
  initial: (): Promise<OpenedPdf | null> => ipcRenderer.invoke('pdf:initial'),
  onCommand: (run: (command: Command) => void) => { ipcRenderer.on('command', (_, command) => run(command)) },
  save: (bytes: Uint8Array): Promise<SaveResult> => ipcRenderer.invoke('pdf:save', bytes),
  saveCopy: (bytes: Uint8Array): Promise<SaveResult | null> => ipcRenderer.invoke('pdf:save-copy', bytes),
}

export type Api = typeof api
contextBridge.exposeInMainWorld('api', api)
