import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Command } from '../main/menu'
import type { OpenedPdf, SaveResult } from '../main/files'
import type { NoteEntry } from '../core/notes'
import type { ImportFields, ManualDraft } from '../core/imports'
import type { BrowserAddView } from '../main/browserAdd'
import type { ImportsView, StagedPdf } from '../main/imports'
import type { PageSize, PdfAbout } from '../pdf/types'
import type { NoteSaved, PaperChoice, PaperNote, PrintedNote } from '../main/notes'
import type { ReaderView } from '../main/reader'
import type { TopicCount, View } from '../main/weekly'
import type { Wording } from '../core/email'
import type { TopicGroup } from '../core/topics'
import type { BackupItem } from '../main/backups'
import type { DropView } from '../main/drops'
import type { CitationFormat } from '../core/citations'
import type { Person } from '../core/people'
import type { OrcidSearch } from '../core/peopleSearch'
import type { Settings, SettingsTab } from '../core/settings'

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
    /** The notes' window is being dragged over this one. */
    onNotesOver: (show: (over: boolean) => void) => listen('reader:notes-over', show),
    onDockNotes: (dock: () => void) => listen('reader:dock-notes', dock),
    /** The paper's note is to be added to the PDF open here, or taken out of it. */
    onNotePages: (change: (note: PrintedNote, remove: boolean) => void) => listen('reader:note-pages', change),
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
    /** As a PDF of its own. size: of its pages. */
    pdf: (note: PrintedNote, size: PageSize): Promise<Uint8Array> => ipcRenderer.invoke('notes:pdf', note, size),
    /** Asks where. Returns the file's name, if saved. */
    exportPdf: (note: PrintedNote, size?: PageSize): Promise<string | undefined> => ipcRenderer.invoke('notes:export-pdf', note, size),
    /** The PDF of the note's paper, to add the note to. Undefined when a reader has it open: that one is told to do it. */
    readPaper: (note: PrintedNote, remove: boolean): Promise<Uint8Array | undefined> => ipcRenderer.invoke('notes:read-paper', note, remove),
    /** After reading it. */
    writePaper: (paper: string, bytes: Uint8Array): Promise<SaveResult> => ipcRenderer.invoke('notes:write-paper', paper, bytes),
    onSaved: (saved: (file: string, text: string, editor: string) => void) => listen('notes:saved', saved),
    onRenamed: (renamed: (from: string, to: string) => void) => listen('notes:renamed', renamed),
    onChanged: (changed: () => void) => listen('notes:changed', changed),
  },

  imports: {
    view: (): Promise<ImportsView> => ipcRenderer.invoke('imports:view'),
    onView: (show: (view: ImportsView) => void) => listen('imports', show),
    search: (fields: ImportFields): Promise<void> => ipcRenderer.invoke('imports:search', fields),
    clearSearch: (): Promise<void> => ipcRenderer.invoke('imports:clear-search'),
    /** Both list the PDFs and return the ids of those to read and identify. */
    choosePdfs: (): Promise<string[]> => ipcRenderer.invoke('imports:choose'),
    dropPdfs: (files: File[]): Promise<string[]> => ipcRenderer.invoke('imports:drop', files.map((f) => webUtils.getPathForFile(f))),
    read: (id: string): Promise<Uint8Array> => ipcRenderer.invoke('imports:read', id),
    /** about: what the PDF says, or why it can't be read. */
    identify: (id: string, about: PdfAbout | string): Promise<void> => ipcRenderer.invoke('imports:identify', id, about),
    /** Returns whether it was added. */
    add: (id: string): Promise<boolean> => ipcRenderer.invoke('imports:add', id),
    addAll: (): Promise<void> => ipcRenderer.invoke('imports:add-all'),
    dismiss: (id: string): Promise<void> => ipcRenderer.invoke('imports:dismiss', id),
    clearPdfs: (): Promise<void> => ipcRenderer.invoke('imports:clear-pdfs'),
    /** A PDF for a paper added by hand. */
    stageChosen: (): Promise<StagedPdf | undefined> => ipcRenderer.invoke('imports:stage-chosen'),
    stageDropped: (file: File): Promise<StagedPdf> => ipcRenderer.invoke('imports:stage-dropped', webUtils.getPathForFile(file)),
    unstage: (id: string): Promise<void> => ipcRenderer.invoke('imports:unstage', id),
    /** Returns whether it's in Collections now. */
    addManual: (draft: ManualDraft, pdf?: string): Promise<boolean> => ipcRenderer.invoke('imports:add-manual', draft, pdf),
    menu: (id: string): Promise<void> => ipcRenderer.invoke('imports:menu', id),
  },

  /** Its own window. */
  settings: {
    open: (tab?: SettingsTab): Promise<void> => ipcRenderer.invoke('settings:open', tab),
    firstTab: (): Promise<SettingsTab | undefined> => ipcRenderer.invoke('settings:first-tab'),
    onTab: (show: (tab: SettingsTab) => void) => listen('settings:tab', show),
  },
  showFolder: (which: 'Papers' | 'Collections' | 'fetched'): Promise<void> => ipcRenderer.invoke('folder:show', which),
  copyBookmark: (): Promise<void> => ipcRenderer.invoke('browser:copy-bookmark'),

  /** Restarts the app as the version that's ready. */
  installUpdate: (): Promise<void> => ipcRenderer.invoke('update:install'),

  /** Papers sent from a browser. */
  browser: {
    view: (): Promise<BrowserAddView | undefined> => ipcRenderer.invoke('browser:view'),
    onView: (show: (view?: BrowserAddView) => void) => listen('browser-add', show),
    /** While it's still looking, this stops it. */
    close: (id: number): Promise<void> => ipcRenderer.invoke('browser:close', id),
    addPage: (): Promise<void> => ipcRenderer.invoke('browser:add-page'),
    /** Whether weeklypapers:// links open this app, and whether that can be changed. */
    links: (): Promise<{ can: boolean; on: boolean }> => ipcRenderer.invoke('browser:links'),
    /** Returns whether it worked. */
    takeLinks: (on: boolean): Promise<boolean> => ipcRenderer.invoke('browser:take-links', on),
    showExtension: (): Promise<void> => ipcRenderer.invoke('browser:show-extension'),
  },

  /** A paper's saved PDF and its supplementary files. name: undefined for the PDF. */
  files: {
    open: (id: string, name: string): Promise<void> => ipcRenderer.invoke('files:open', id, name),
    add: (id: string): Promise<void> => ipcRenderer.invoke('files:add', id),
    showAll: (id: string): Promise<void> => ipcRenderer.invoke('files:show-all', id),
    menu: (id: string): Promise<void> => ipcRenderer.invoke('files:menu', id),
    main: (id: string): Promise<{ name: string; size?: number } | undefined> => ipcRenderer.invoke('files:main', id),
    setMain: (id: string, name?: string): Promise<void> => ipcRenderer.invoke('files:set-main', id, name),
    remove: (id: string, name?: string): Promise<void> => ipcRenderer.invoke('files:remove', id, name),
    show: (id: string, name?: string): Promise<void> => ipcRenderer.invoke('files:show', id, name),
    onManage: (manage: (id: string) => void) => listen('manage-files', manage),
    drop: (id: string, files: File[]): Promise<DropView | undefined> => ipcRenderer.invoke('files:drop', id, files.map((f) => webUtils.getPathForFile(f))),
    readDropped: (id: string, index: number): Promise<Uint8Array> => ipcRenderer.invoke('files:drop-read', id, index),
    looksLikeMain: (id: string, about: PdfAbout): Promise<boolean | undefined> => ipcRenderer.invoke('files:drop-looks', id, about),
    saveDropped: (id: string, main: number | undefined, others: number[]): Promise<boolean> => ipcRenderer.invoke('files:drop-save', id, main, others),
    cancelDrop: (id: string): Promise<void> => ipcRenderer.invoke('files:drop-cancel', id),
  },
  weekly: {
    view: (): Promise<View> => ipcRenderer.invoke('weekly:view'),
    onView: (show: (view: View) => void) => { ipcRenderer.on('view', (_, view) => show(view)) },
    refresh: (): Promise<void> => ipcRenderer.invoke('weekly:refresh'),
    change: (change: Partial<Settings>): Promise<void> => ipcRenderer.invoke('weekly:settings', change),
    follow: (person: Person): Promise<void> => ipcRenderer.invoke('people:follow', person),
    searchOrcid: (person: Person): Promise<OrcidSearch> => ipcRenderer.invoke('people:orcid', person),
    setApiKey: (key: string): Promise<void> => ipcRenderer.invoke('weekly:api-key', key),
    testApiKey: (key: string): Promise<{ ok: boolean; message: string }> => ipcRenderer.invoke('weekly:test-key', key),
    countTopic: (source: TopicCount, topic: TopicGroup): Promise<number | undefined> => ipcRenderer.invoke('weekly:count-topic', source, topic),
    previewEmail: (wording: Wording): Promise<{ subject: string; body: string } | undefined> => ipcRenderer.invoke('weekly:preview-email', wording),
    signIn: (through: 'library' | 'institution'): Promise<void> => ipcRenderer.invoke('weekly:sign-in', through),
    rewriteSummaries: (): Promise<void> => ipcRenderer.invoke('widgets:rewrite'),
    backups: (): Promise<BackupItem[]> => ipcRenderer.invoke('backup:list'),
    restoreBackup: (id: string): Promise<void> => ipcRenderer.invoke('backup:restore', id),
    turnSync: (on: boolean): Promise<void> => ipcRenderer.invoke('sync:turn', on),
    forgetDevice: (id: string): Promise<void> => ipcRenderer.invoke('sync:forget', id),
    toggleDismissed: (id: string): Promise<void> => ipcRenderer.invoke('weekly:dismiss', id),
    toggleLater: (id: string): Promise<void> => ipcRenderer.invoke('weekly:later', id),
    restore: (id: string): Promise<void> => ipcRenderer.invoke('weekly:restore', id),
    toggleCollected: (id: string): Promise<void> => ipcRenderer.invoke('library:collect', id),
    setLabel: (id: string, label: string, on: boolean): Promise<void> => ipcRenderer.invoke('library:label', id, label, on),
    renameLabel: (label: string, name: string): Promise<void> => ipcRenderer.invoke('library:rename-label', label, name),
    deleteLabel: (label: string): Promise<void> => ipcRenderer.invoke('library:delete-label', label),
    /** Opens Cell's page for it in the browser, and watches Downloads. */
    getFullIssue: (): Promise<void> => ipcRenderer.invoke('full-issue:get'),
    stopFullIssue: (): Promise<void> => ipcRenderer.invoke('full-issue:stop'),
    showFullIssues: (): Promise<void> => ipcRenderer.invoke('full-issue:show'),
    deleteFullIssues: (): Promise<void> => ipcRenderer.invoke('full-issue:delete'),
    /** What can go in a ZIP: these papers, everything or a label. name: for a ZIP of these. */
    exportMenu: (ids: string[], name: string): Promise<void> => ipcRenderer.invoke('library:export-menu', ids, name),
    exportLabel: (label: string): Promise<void> => ipcRenderer.invoke('library:export-label', label),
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
