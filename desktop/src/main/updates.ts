// New versions come from the project's GitHub releases. They're downloaded in the background and installed when the app quits, or
// straight away with Restart to Update.
import { app, autoUpdater as macUpdater, dialog, type BrowserWindow } from 'electron'
import updater from 'electron-updater'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const CHECK_EVERY = 4 * 60 * 60_000
/** The newest release has nothing for this system, such as one of the Swift app's. */
const NOTHING_HERE = ['ERR_UPDATER_CHANNEL_FILE_NOT_FOUND', 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND', 'ERR_UPDATER_NO_PUBLISHED_VERSIONS']
const nothingHere = (e: Error & { code?: string }) => NOTHING_HERE.includes(e?.code ?? '')

/** Only installers made by electron-builder have the file that says where updates are; `npm run dev` and package:local don't.
 *  Another data folder means a test. */
export const canUpdate = () => app.isPackaged && existsSync(join(process.resourcesPath, 'app-update.yml')) && !app.commandLine.hasSwitch('user-data-dir')

export class Updates {
  onChange = () => {}
  /** The version waiting to be installed. */
  ready?: string
  /** On a Mac: the windows are closing so that the update can be installed, which quits the app by itself. */
  restarting = false
  private readonly updater = updater.autoUpdater
  private looking?: Promise<string | undefined>

  constructor() {
    this.updater.logger = null
    // On Linux, a .deb asks for the password, which shouldn't come up unasked while quitting.
    this.updater.autoInstallOnAppQuit = process.platform !== 'linux' || !!process.env.APPIMAGE
    this.updater.on('error', (e) => { if (!nothingHere(e)) console.error('Couldn’t update:', e.message) })
    let downloaded: string | undefined
    const ready = () => { this.ready = downloaded; this.onChange() }
    this.updater.on('update-downloaded', ({ version }) => {
      downloaded = version
      if (process.platform !== 'darwin') ready()
    })
    // macOS still has to unpack and check it. Quitting before that would leave the old version.
    if (process.platform === 'darwin') macUpdater.on('update-downloaded', ready)
  }

  start() {
    const look = () => void this.look().catch(() => {})   // already logged
    look()
    setInterval(look, CHECK_EVERY)
  }

  /** The newer version there is, if any. It's then being downloaded, or ready. */
  private look() {
    return this.looking ??= this.updater.checkForUpdates()
      .then((found) => {
        found?.downloadPromise?.catch(() => {})
        return found?.isUpdateAvailable ? found.updateInfo.version : undefined
      }, (e) => {
        if (nothingHere(e)) return undefined
        throw e
      })
      .finally(() => { this.looking = undefined })
  }

  /** From the menu, so it always answers. */
  async ask(window?: BrowserWindow) {
    const show = (options: Electron.MessageBoxOptions) => window && !window.isDestroyed() ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options)
    let found: string | undefined
    try {
      found = this.ready ?? await this.look()
    } catch {
      await show({ type: 'warning', message: 'Couldn’t check for updates', detail: 'Check the internet connection and try again.' })
      return
    }
    if (this.ready) {
      const { response } = await show({ message: `Weekly Papers ${this.ready} is ready`, detail: 'It’s installed when the app restarts, or the next time you quit.', buttons: ['Restart to Update', 'Later'], defaultId: 0, cancelId: 1 })
      if (response === 0) this.install()
    } else if (found) await show({ message: `Weekly Papers ${found} is being downloaded`, detail: 'The sidebar shows when it’s ready.' })
    else await show({ message: 'Weekly Papers is up to date', detail: `This is version ${app.getVersion()}.` })
  }

  install() {
    if (!this.ready) return
    this.restarting = process.platform === 'darwin'
    this.updater.quitAndInstall(true, true)
  }
}
