import { createRoot } from 'react-dom/client'
import type { Api } from '../preload'

declare global { interface Window { api: Api; /** Called by main/notePdf.ts. */ printNote: (text: string, height: number) => Promise<void> } }

if (navigator.platform.startsWith('Mac')) document.documentElement.dataset.mac = ''
if (location.search === '?print') window.printNote = async (...note) => (await import('./notes/print')).print(...note)
// Loaded separately: the reader starts the PDF engine.
else {
  const Page = location.search === '?reader' ? (await import('./Reader')).Reader : location.search === '?settings' ? (await import('./Settings')).SettingsWindow : (await import('./App')).App
  createRoot(document.getElementById('root')!).render(<Page />)
}
