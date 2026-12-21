import { Menu, type MenuItemConstructorOptions } from 'electron'

export type Command = 'open' | 'saveCopy' | 'highlight' | 'underline' | 'comment' | 'zoomIn' | 'zoomOut' | 'fit'

export function createMenu(run: (command: Command) => void): Menu {
  // The page handles the keys itself (so a comment box can keep its own); the menu only shows them.
  const item = (label: string, accelerator: string, command: Command): MenuItemConstructorOptions =>
    ({ label, accelerator, registerAccelerator: false, click: () => run(command) })
  return Menu.buildFromTemplate([
    { label: '&File', submenu: [
      item('&Open PDF…', 'Ctrl+O', 'open'),
      item('Save a &Copy…', 'Ctrl+Shift+S', 'saveCopy'),
      { type: 'separator' },
      { role: 'quit' },
    ] },
    { label: '&Edit', submenu: [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }] },
    { label: '&Markup', submenu: [
      item('&Highlight', 'Ctrl+Alt+H', 'highlight'),
      item('&Underline', 'Ctrl+Alt+U', 'underline'),
      item('&Comment…', 'Ctrl+Alt+M', 'comment'),
    ] },
    { label: '&View', submenu: [
      item('Zoom &In', 'Ctrl+=', 'zoomIn'),
      item('Zoom &Out', 'Ctrl+-', 'zoomOut'),
      item('&Fit Width', 'Ctrl+0', 'fit'),
      { type: 'separator' },
      { role: 'togglefullscreen' },
      { role: 'toggleDevTools' },
    ] },
  ])
}
