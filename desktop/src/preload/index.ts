import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Command } from '../main/menu'
import type { OpenedPdf, SaveResult } from '../main/files'
import type { ReaderView } from '../main/reader'
import type { View } from '../main/weekly'
import type { Settings } from '../core/settings'

const api = {
  run: (command: Command): Promise<void> => ipcRenderer.invoke('run', command),
  onCommand: (run: (command: Command) => void) => { ipcRenderer.on('command', (_, command) => run(command)) },
  /** A right-click menu at the pointer. Returns the item chosen, if any. */
  menu: (items: string[]): Promise<number | undefined> => ipcRenderer.invoke('menu', items),

  reader: {
    view: (): Promise<ReaderView> => ipcRenderer.invoke('reader:view'),
    onView: (show: (view: ReaderView) => void) => { ipcRenderer.on('reader', (_, view) => show(view)) },
    read: (): Promise<OpenedPdf> => ipcRenderer.invoke('reader:read'),
    write: (bytes: Uint8Array): Promise<SaveResult> => ipcRenderer.invoke('reader:write', bytes),
    /** move: marks made from now on go into the copy. */
    saveCopy: (bytes: Uint8Array, move: boolean): Promise<SaveResult | null> => ipcRenderer.invoke('reader:save-copy', bytes, move),
    /** Into Papers/. Marks have to be written first. */
    save: (): Promise<void> => ipcRenderer.invoke('reader:save'),
    openInBrowser: (): Promise<void> => ipcRenderer.invoke('reader:browser'),
    tryAgain: (): Promise<void> => ipcRenderer.invoke('reader:again'),
    choosePdf: (): Promise<void> => ipcRenderer.invoke('reader:choose'),
    useSuggested: (): Promise<void> => ipcRenderer.invoke('reader:suggested'),
    drop: (file: File): Promise<void> => ipcRenderer.invoke('reader:drop', webUtils.getPathForFile(file)),
    /** Where the sign-in page goes. */
    place: (area: { x: number; y: number; width: number; height: number }): Promise<void> => ipcRenderer.invoke('reader:place', area),
  },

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
    forgetSignIn: (): Promise<void> => ipcRenderer.invoke('weekly:forget-sign-in'),
    /** In a reader window. */
    open: (id: string): Promise<void> => ipcRenderer.invoke('weekly:open', id),
    openSpringerSite: (): Promise<void> => ipcRenderer.invoke('weekly:springer-site'),
  },
}

export type Api = typeof api
contextBridge.exposeInMainWorld('api', api)
