import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Command } from '../main/menu'
import type { OpenedPdf, SaveResult } from '../main/files'
import type { NoteEntry } from '../core/notes'
import type { NoteSaved, PaperChoice, PaperNote } from '../main/notes'
import type { ReaderView } from '../main/reader'
import type { View } from '../main/weekly'
import type { CitationFormat } from '../core/citations'
import type { Person } from '../core/people'
import type { OrcidSearch } from '../core/peopleSearch'
import type { Settings } from '../core/settings'

/** Returns how to stop listening. */
function listen<A extends unknown[]>(channel: string, listener: (...args: A) => void): () => void {
  const wrapped = (_: unknown, ...args: unknown[]) => listener(...args as A)
  ipcRenderer.on(channel, wrapped)
  return () => { ipcRenderer.removeListener(channel, wrapped) }
}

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
    /** Out of Papers/, after asking. Marks have to be written first. */
    unsave: (): Promise<void> => ipcRenderer.invoke('reader:unsave'),
    openInBrowser: (): Promise<void> => ipcRenderer.invoke('reader:browser'),
    tryAgain: (): Promise<void> => ipcRenderer.invoke('reader:again'),
    choosePdf: (): Promise<void> => ipcRenderer.invoke('reader:choose'),
    useSuggested: (): Promise<void> => ipcRenderer.invoke('reader:suggested'),
    drop: (file: File): Promise<void> => ipcRenderer.invoke('reader:drop', webUtils.getPathForFile(file)),
    /** Where the sign-in page goes. */
    place: (area: { x: number; y: number; width: number; height: number }): Promise<void> => ipcRenderer.invoke('reader:place', area),
  },

  notes: {
    list: (): Promise<NoteEntry[]> => ipcRenderer.invoke('notes:list'),
    /** Undefined when there's no such note yet. */
    read: (file: string): Promise<string | undefined> => ipcRenderer.invoke('notes:read', file),
    /** known: the text last read or saved. leaving: the editor is closing. */
    write: (file: string, text: string, known: string | undefined, editor: string, leaving?: boolean): Promise<NoteSaved> =>
      ipcRenderer.invoke('notes:write', file, text, known, editor, leaving),
    /** The note of the paper in this reader window. */
    ofPaper: (): Promise<PaperNote | undefined> => ipcRenderer.invoke('notes:of-paper'),
    papers: (): Promise<PaperChoice[]> => ipcRenderer.invoke('notes:papers'),
    create: (title: string): Promise<string | undefined> => ipcRenderer.invoke('notes:create', title),
    rename: (file: string, title: string): Promise<string | undefined> => ipcRenderer.invoke('notes:rename', file, title),
    /** Asks first. Returns whether it went. */
    remove: (file: string): Promise<boolean> => ipcRenderer.invoke('notes:remove', file),
    show: (file: string): Promise<void> => ipcRenderer.invoke('notes:show', file),
    hasObsidian: (): Promise<boolean> => ipcRenderer.invoke('notes:has-obsidian'),
    openInObsidian: (file: string): Promise<void> => ipcRenderer.invoke('notes:obsidian', file),
    /** Names of the pictures now in Notes/attachments. */
    choosePictures: (): Promise<string[]> => ipcRenderer.invoke('notes:choose-pictures'),
    addPictures: async (files: File[]): Promise<string[]> => ipcRenderer.invoke('notes:add-pictures',
      await Promise.all(files.map(async (f) => webUtils.getPathForFile(f) || new Uint8Array(await f.arrayBuffer())))),
    openLink: (url: string): Promise<void> => ipcRenderer.invoke('notes:link', url),
    onSaved: (saved: (file: string, text: string, editor: string) => void) => listen('notes:saved', saved),
    onRenamed: (renamed: (from: string, to: string) => void) => listen('notes:renamed', renamed),
    onChanged: (changed: () => void) => listen('notes:changed', changed),
  },

  weekly: {
    view: (): Promise<View> => ipcRenderer.invoke('weekly:view'),
    onView: (show: (view: View) => void) => { ipcRenderer.on('view', (_, view) => show(view)) },
    refresh: (): Promise<void> => ipcRenderer.invoke('weekly:refresh'),
    change: (change: Partial<Settings>): Promise<void> => ipcRenderer.invoke('weekly:settings', change),
    follow: (person: Person): Promise<void> => ipcRenderer.invoke('people:follow', person),
    searchOrcid: (person: Person): Promise<OrcidSearch> => ipcRenderer.invoke('people:orcid', person),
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
    /** Returns how many were copied. */
    copyCitations: (ids: string[], format: CitationFormat): Promise<number> => ipcRenderer.invoke('citations:copy', ids, format),
    /** Asks where. Returns the file's name, if saved. */
    saveCitations: (ids: string[], format: CitationFormat): Promise<string | undefined> => ipcRenderer.invoke('citations:save', ids, format),
    openDoi: (id: string): Promise<void> => ipcRenderer.invoke('weekly:doi', id),
    /** Starts a draft in the mail app. */
    email: (id: string): Promise<void> => ipcRenderer.invoke('weekly:email', id),
    showFile: (id: string): Promise<void> => ipcRenderer.invoke('weekly:show-file', id),
    openSpringerSite: (): Promise<void> => ipcRenderer.invoke('weekly:springer-site'),
  },
}

export type Api = typeof api
contextBridge.exposeInMainWorld('api', api)
