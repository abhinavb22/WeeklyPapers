import { Menu, type MenuItemConstructorOptions } from 'electron'

export type Command = 'open' | 'saveCopy' | 'highlight' | 'underline' | 'comment' | 'zoomIn' | 'zoomOut' | 'fit'

const mac = process.platform === 'darwin'

export function createMenu(run: (command: Command) => void): Menu {
  // On Windows and Linux the page handles the keys itself (so a comment box can keep its own) and the menu
  // only shows them. On a Mac the menu always handles them.
  const item = (label: string, accelerator: string, command: Command): MenuItemConstructorOptions =>
    ({ label, accelerator, registerAccelerator: false, click: () => run(command) })
  const markup = mac ? 'Ctrl+Cmd' : 'Ctrl+Alt'   // as in the Swift app; ⌥⌘H is Hide Others
  return Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' as const }] : []),
    { label: '&File', submenu: [
      item('&Open PDF…', 'CmdOrCtrl+O', 'open'),
      item('Save a &Copy…', 'CmdOrCtrl+Shift+S', 'saveCopy'),
      { type: 'separator' },
      { role: mac ? 'close' : 'quit' },
    ] },
    { label: '&Edit', submenu: [
      { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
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
  ])
}
