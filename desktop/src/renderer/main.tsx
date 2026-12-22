import { createRoot } from 'react-dom/client'
import type { Api } from '../preload'

declare global { interface Window { api: Api } }

if (navigator.platform.startsWith('Mac')) document.documentElement.dataset.mac = ''
// Loaded separately: the reader starts the PDF engine.
const Page = location.search === '?reader' ? (await import('./Reader')).Reader : (await import('./App')).App
createRoot(document.getElementById('root')!).render(<Page />)
