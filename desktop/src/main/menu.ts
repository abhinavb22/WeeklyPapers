import { Menu, type MenuItemConstructorOptions } from 'electron'

export type Command = 'open' | 'saveCopy' | 'highlight' | 'underline' | 'comment' | 'zoomIn' | 'zoomOut' | 'fit'
  | 'folder' | 'weekly' | 'refresh' | 'find' | 'settings'

const mac = process.platform === 'darwin'

export function createMenu(run: (command: Command) => void): Menu {
  // On Windows and Linux the page handles the keys itself (so a comment box can keep its own) and the menu
  // only shows them, except for the app-wide ones. On a Mac the menu always handles them.
  const item = (label: string, accelerator: string, command: Command, registerAccelerator = false): MenuItemConstructorOptions =>
    ({ label, accelerator: accelerator || undefined, registerAccelerator, click: () => run(command) })
  const markup = mac ? 'Ctrl+Cmd' : 'Ctrl+Alt'   // as in the Swift app; ⌥⌘H is Hide Others
  return Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' as const, submenu: [
      { role: 'about' as const }, { type: 'separator' as const },
      item('Settings…', 'Cmd+,', 'settings'), { type: 'separator' as const },
      { role: 'services' as const }, { type: 'separator' as const },
      { role: 'hide' as const }, { role: 'hideOthers' as const }, { role: 'unhide' as const }, { type: 'separator' as const },
      { role: 'quit' as const },
    ] }] : []),
    { label: '&File', submenu: [
      item('&Open PDF…', 'CmdOrCtrl+O', 'open'),
      item('Choose &Folder…', '', 'folder'),
      item('Save a &Copy…', 'CmdOrCtrl+Shift+S', 'saveCopy'),
      { type: 'separator' },
      item('&Refresh Papers', 'CmdOrCtrl+R', 'refresh', true),
      ...(mac ? [] : [item('&Settings…', 'Ctrl+,', 'settings', true)]),
      { type: 'separator' },
      { role: mac ? 'close' : 'quit' },
    ] },
    { label: '&Edit', submenu: [
      { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      { type: 'separator' },
      item('&Find', 'CmdOrCtrl+F', 'find', true),
    ] },
    { label: '&Markup', submenu: [
      item('&Highlight', `${markup}+H`, 'highlight'),
      item('&Underline', `${markup}+U`, 'underline'),
      item('&Comment…', `${markup}+M`, 'comment'),
    ] },
    { label: '&View', submenu: [
      item('Zoom &In', 'CmdOrCtrl+=', 'zoomIn'),
      item('Zoom &Out', 'CmdOrCtrl+-', 'zoomOut'),
      item('&Fit Width', 'CmdOrCtrl+0', 'fit'),
      { type: 'separator' },
      { role: 'togglefullscreen' },
      { role: 'toggleDevTools' },
    ] },
    { label: '&Window', submenu: [
      item('&Weekly Papers', 'CmdOrCtrl+Shift+1', 'weekly', true),
      { role: 'minimize' },
      ...(mac ? [{ role: 'zoom' as const }, { type: 'separator' as const }, { role: 'front' as const }] : [{ role: 'close' as const }]),
    ] },
  ])
}
