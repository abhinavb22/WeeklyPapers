import { contextBridge, ipcRenderer } from 'electron'
import type { Command } from '../main/menu'
import type { OpenedPdf, SaveResult } from '../main/files'
import type { View } from '../main/weekly'
import type { Settings } from '../core/settings'

const api = {
  open: (): Promise<OpenedPdf | null> => ipcRenderer.invoke('pdf:open'),
  /** The PDF this window was opened for. */
  initial: (): Promise<OpenedPdf> => ipcRenderer.invoke('pdf:initial'),
  run: (command: Command): Promise<void> => ipcRenderer.invoke('run', command),
  onCommand: (run: (command: Command) => void) => { ipcRenderer.on('command', (_, command) => run(command)) },
  save: (bytes: Uint8Array): Promise<SaveResult> => ipcRenderer.invoke('pdf:save', bytes),
  saveCopy: (bytes: Uint8Array): Promise<SaveResult | null> => ipcRenderer.invoke('pdf:save-copy', bytes),

  weekly: {
    view: (): Promise<View> => ipcRenderer.invoke('weekly:view'),
    onView: (show: (view: View) => void) => { ipcRenderer.on('view', (_, view) => show(view)) },
    refresh: (): Promise<void> => ipcRenderer.invoke('weekly:refresh'),
    change: (change: Partial<Settings>): Promise<void> => ipcRenderer.invoke('weekly:settings', change),
    setApiKey: (key: string): Promise<void> => ipcRenderer.invoke('weekly:api-key', key),
    toggleDismissed: (id: string): Promise<void> => ipcRenderer.invoke('weekly:dismiss', id),
    toggleLater: (id: string): Promise<void> => ipcRenderer.invoke('weekly:later', id),
    restore: (id: string): Promise<void> => ipcRenderer.invoke('weekly:restore', id),
    toggleCollected: (id: string): Promise<void> => ipcRenderer.invoke('library:collect', id),
    setLabel: (id: string, label: string, on: boolean): Promise<void> => ipcRenderer.invoke('library:label', id, label, on),
    renameLabel: (label: string, name: string): Promise<void> => ipcRenderer.invoke('library:rename-label', label, name),
    deleteLabel: (label: string): Promise<void> => ipcRenderer.invoke('library:delete-label', label),
    toggleRemoving: (id: string): Promise<void> => ipcRenderer.invoke('library:remove', id),
    toggleListed: (id: string): Promise<void> => ipcRenderer.invoke('library:list', id),
    toggleRead: (id: string): Promise<void> => ipcRenderer.invoke('library:read', id),
    moveUnread: (id: string, before?: string): Promise<void> => ipcRenderer.invoke('library:move', id, before),
    /** The right-click menu. */
    menu: (id: string): Promise<void> => ipcRenderer.invoke('weekly:menu', id),
    /** Its PDF if it's saved, otherwise its page in the user's own browser. */
    open: (id: string): Promise<void> => ipcRenderer.invoke('weekly:open', id),
    openSpringerSite: (): Promise<void> => ipcRenderer.invoke('weekly:springer-site'),
  },
}

export type Api = typeof api
contextBridge.exposeInMainWorld('api', api)
