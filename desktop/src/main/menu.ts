import { DATA_FORMATS, FORMATS, STYLES, type CitationFormat } from '../core/citations'
import { app, Menu, type MenuItemConstructorOptions } from 'electron'

export type Command = 'open' | 'saveCopy' | 'highlight' | 'underline' | 'comment' | 'erase' | 'undo' | 'redo' | 'zoomIn' | 'zoomOut' | 'fit' | 'columns' | 'marks'
  | 'notes' | 'saveFile' | 'findNext' | 'findPrevious'
  | 'folder' | 'readingList' | 'weekly' | 'refresh' | 'find' | 'settings' | 'updates'

const mac = process.platform === 'darwin'
/** app.name is the package's, which can't change: the folder with the app's data is named after it. The test copy has its own. */
const NAME = app.name === 'weekly-papers-desktop' ? 'Weekly Papers' : app.name

/** In the Citations menu, by format. */
export const styleItem = (format: CitationFormat) => `citation-${format}`

export function createMenu(run: (command: Command) => void, setStyle: (format: CitationFormat) => void, canUpdate: boolean): Menu {
  // On Windows and Linux the page handles the keys itself (so a comment box can keep its own) and the menu
  // only shows them, except for the app-wide ones. On a Mac the menu always handles them.
  const item = (label: string, accelerator: string, command: Command, registerAccelerator = false): MenuItemConstructorOptions =>
    ({ label, accelerator: accelerator || undefined, registerAccelerator, click: () => run(command) })
  const style = (format: CitationFormat): MenuItemConstructorOptions => ({ id: styleItem(format), label: FORMATS[format].title, type: 'radio', click: () => setStyle(format) })
  const updates = canUpdate ? [item('Check for &Updates…', '', 'updates')] : []
  const markup = mac ? 'Ctrl+Cmd' : 'Ctrl+Alt'   // as in the Swift app; ⌥⌘H is Hide Others
  return Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' as const, submenu: [
      { role: 'about' as const, label: `About ${NAME}` }, ...updates, { type: 'separator' as const },
      item('Settings…', 'Cmd+,', 'settings'), { type: 'separator' as const },
      { role: 'services' as const }, { type: 'separator' as const },
      { role: 'hide' as const, label: `Hide ${NAME}` }, { role: 'hideOthers' as const }, { role: 'unhide' as const }, { type: 'separator' as const },
      { role: 'quit' as const, label: `Quit ${NAME}` },
    ] }] : []),
    { label: '&File', submenu: [
      item('&Open PDF…', 'CmdOrCtrl+O', 'open'),
      item('Choose &Folder…', '', 'folder'),
      item('&Save File to Papers', 'CmdOrCtrl+S', 'saveFile'),
      item('Save a &Copy…', 'CmdOrCtrl+Shift+S', 'saveCopy'),
      { type: 'separator' },
      item('&Refresh Papers', 'CmdOrCtrl+R', 'refresh', true),
      ...(mac ? [] : [item('&Settings…', 'Ctrl+,', 'settings', true), ...updates]),
      { type: 'separator' },
      { role: mac ? 'close' : 'quit' },
    ] },
    { label: '&Edit', submenu: [
      item('&Undo', 'CmdOrCtrl+Z', 'undo'), item('&Redo', mac ? 'Cmd+Shift+Z' : 'Ctrl+Y', 'redo'), { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      { type: 'separator' },
      item('&Find', 'CmdOrCtrl+F', 'find', true),
      item('Find &Next', 'CmdOrCtrl+G', 'findNext', true),
      item('Find &Previous', 'CmdOrCtrl+Shift+G', 'findPrevious', true),
    ] },
    { label: '&Markup', submenu: [
      item('&Highlight', `${markup}+H`, 'highlight'),
      item('&Underline', `${markup}+U`, 'underline'),
      item('&Comment…', `${markup}+M`, 'comment'),
      item('&Erase', `${markup}+E`, 'erase'),
    ] },
    { label: '&View', submenu: [
      item('Zoom &In', 'CmdOrCtrl+=', 'zoomIn'),
      item('Zoom &Out', 'CmdOrCtrl+-', 'zoomOut'),
      item('&Fit', 'CmdOrCtrl+0', 'fit'),
      item('Co&lumn View', '', 'columns'),
      item('Comments and &Marks', '', 'marks'),
      item('&Notes', 'CmdOrCtrl+Shift+N', 'notes', true),
      { type: 'separator' },
      { role: 'togglefullscreen' },
      { role: 'toggleDevTools' },
    ] },
    { label: '&Citations', submenu: [
      { label: 'Copy Citations As', enabled: false },
      ...[...STYLES, ...DATA_FORMATS.filter((f) => f !== 'csl')].map(style),
      { type: 'separator' },
      { label: 'Click “ after a paper’s title to copy its citation in this style.', enabled: false },
    ] },
    { label: '&Window', submenu: [
      item('&Weekly Papers', 'CmdOrCtrl+Shift+1', 'weekly', true),
      { role: 'minimize' },
      ...(mac ? [{ role: 'zoom' as const }, { type: 'separator' as const }, { role: 'front' as const }] : [{ role: 'close' as const }]),
    ] },
  ])
}
