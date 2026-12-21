import { createRoot } from 'react-dom/client'
import type { Api } from '../preload'
import { Reader } from './Reader'

declare global { interface Window { api: Api } }

createRoot(document.getElementById('root')!).render(<Reader />)
