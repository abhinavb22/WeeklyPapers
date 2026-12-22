import { safeStorage } from 'electron'
import type { JsonFile } from './store'

/** A text encrypted by the system's keychain: the Springer Nature API key, or the library sign-in. */
export class Secret<K extends string> {
  value = ''
  /** Kept until the app quits, because this Linux system has no keyring to protect it. */
  temporary = false

  constructor(private file: JsonFile<Record<K, string>>, private name: K) {
    const stored = file.load()?.[name]
    if (!stored) return
    try { this.value = safeStorage.decryptString(Buffer.from(stored, 'base64')) } catch { /* another user or computer: ask again */ }
  }

  set(value: string) {
    this.value = value
    const secure = safeStorage.isEncryptionAvailable() && !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
    this.temporary = value !== '' && !secure
    this.file.save({ [this.name]: value && secure ? safeStorage.encryptString(value).toString('base64') : '' } as Record<K, string>)
  }

  saved = () => this.file.saved()
}
