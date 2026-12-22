// The publishers' sites: fetching PDFs, and the built-in browser for signing in. Its cookies are kept in memory and, like
// App/SessionKeeper.swift, saved encrypted, because library sign-ins mostly use cookies a browser forgets when it quits.
import { app, BrowserWindow, session, WebContentsView, type Cookie, type Session, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { isPdf } from './files'
import type { Secret } from './secrets'

const MAX_AGE = 30 * 86_400_000
const ABORTED = -3

interface Saved { savedAt: number; cookies: Cookie[] }

export class Publishers {
  onChange = () => {}
  /** When the sign-in was last saved. */
  savedAt?: number
  private session: Session
  private restored: Promise<void>
  private timer?: NodeJS.Timeout
  private signInWindow?: BrowserWindow
  /** Sign-in pages waiting for their PDF. */
  private waiting = new Map<WebContents, (path: string) => void>()

  constructor(private secret: Secret<'cookies'>) {
    this.session = session.fromPartition('publishers')
    this.session.setPermissionRequestHandler((_contents, _permission, answer) => answer(false))
    // Pages would show PDFs in Chromium's own viewer; as attachments they're downloaded.
    this.session.webRequest.onHeadersReceived(({ resourceType, responseHeaders = {} }, answer) => {
      const header = (name: string) => Object.keys(responseHeaders).find((k) => k.toLowerCase() === name) ?? name
      if (resourceType.endsWith('Frame') && responseHeaders[header('content-type')]?.[0]?.includes('application/pdf')) {
        responseHeaders[header('content-disposition')] = ['attachment']
      }
      answer({ responseHeaders })
    })
    this.session.on('will-download', (event, item, contents) => {
      const arrived = this.waiting.get(contents)
      if (!arrived || !item.getMimeType().includes('pdf')) return event.preventDefault()
      const path = join(app.getPath('temp'), `weekly-papers-${randomUUID()}.pdf`)
      item.setSavePath(path)
      item.once('done', (_, state) => { if (state === 'completed' && this.waiting.has(contents)) arrived(path) })
    })
    this.restored = this.restore().finally(() => this.session.cookies.on('changed', this.changed))
  }

  // MARK: Keeping the sign-in

  private async restore() {
    if (!this.secret.value) return
    const { savedAt, cookies } = JSON.parse(this.secret.value) as Saved
    if (Date.now() - savedAt > MAX_AGE) return this.secret.set('')
    await Promise.all(cookies.map(({ hostOnly, domain = '', name, value, path = '/', secure, httpOnly, expirationDate, sameSite }) => this.session.cookies.set({
      url: `http${secure ? 's' : ''}://${domain.replace(/^\./, '')}${path}`, ...(hostOnly ? {} : { domain }), name, value, path, secure, httpOnly, expirationDate, sameSite,
    }).catch(() => {})))   // expired since
    this.savedAt = savedAt
  }

  /** Cookies change in bursts during a sign-in. */
  private changed = () => {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.keep(), 2000)
  }

  private async keep() {
    clearTimeout(this.timer)
    this.timer = undefined
    const cookies = await this.session.cookies.get({})
    const savedAt = Date.now()
    this.savedAt = cookies.length ? savedAt : undefined
    this.secret.set(cookies.length ? JSON.stringify({ savedAt, cookies } satisfies Saved) : '')
    this.onChange()
  }

  async forget() {
    await this.session.clearStorageData()
    await this.keep()
  }

  async saved() {
    if (this.timer) await this.keep()
    await this.secret.saved()
  }

  // MARK: Getting PDFs

  /** Undefined when the site answers with a web page: it wants a sign-in. */
  async fetchPdf(url: string): Promise<Uint8Array | undefined> {
    await this.restored
    const answer = await this.session.fetch(url, { credentials: 'include', headers: { 'User-Agent': 'WeeklyPapers/1.0 (desktop)' } })
    if (answer.status === 401 || answer.status === 403) return undefined
    if (!answer.ok) throw new Error(`The publisher’s site returned HTTP ${answer.status}.`)
    if (!answer.headers.get('content-type')?.includes('pdf')) return undefined
    const bytes = new Uint8Array(await answer.arrayBuffer())
    return isPdf(bytes) ? bytes : undefined
  }

  /** A page to sign in on. The PDF it leads to is saved instead of shown. */
  signIn(url: string, arrived: (path: string) => void, failed: (reason: string) => void): WebContentsView {
    const view = new WebContentsView({ webPreferences: this.preferences })
    view.setBackgroundColor('#ffffff')
    const { webContents } = view
    this.waiting.set(webContents, arrived)
    webContents.once('destroyed', () => this.waiting.delete(webContents))
    this.browse(webContents, url, failed)
    return view
  }

  private get preferences() { return { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false } }

  /** Signing in before any paper needs it. Nothing is downloaded here. */
  openSignIn(url: string, failed: (window: BrowserWindow, reason: string) => void) {
    this.signInWindow?.close()
    const window = this.signInWindow = new BrowserWindow({ width: 900, height: 760, title: 'Sign In', backgroundColor: '#ffffff', autoHideMenuBar: true, webPreferences: this.preferences })
    const { webContents } = window
    // The title says which site it really is, whatever the page calls itself.
    window.on('page-title-updated', (event) => event.preventDefault())
    webContents.on('did-navigate', (_, address) => window.setTitle(`Sign In: ${new URL(address).host}. Close this window when you’re done.`))
    window.on('closed', () => { if (this.signInWindow === window) this.signInWindow = undefined })
    this.browse(webContents, url, (reason) => failed(window, reason))
  }

  private browse(webContents: WebContents, url: string, failed: (reason: string) => void) {
    const isWeb = (link: string) => /^https?:/i.test(link)
    const load = (link: string) => webContents.loadURL(link).catch(() => {})   // did-fail-load tells
    webContents.setWindowOpenHandler(({ url: link }) => { if (isWeb(link)) void load(link); return { action: 'deny' } })
    webContents.on('will-navigate', (event) => { if (!isWeb(event.url)) event.preventDefault() })
    webContents.on('did-fail-load', (_, code, description, _url, isMainFrame) => { if (isMainFrame && code !== ABORTED) failed(description) })
    void load(url)
  }
}
