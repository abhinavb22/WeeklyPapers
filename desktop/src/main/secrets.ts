import { safeStorage } from 'electron'
import type { JsonFile } from './store'

/** The Springer Nature API key, encrypted by the system's keychain. */
export class ApiKey {
  value = ''
  /** Kept until the app quits, because this Linux system has no keyring to protect it. */
  temporary = false

  constructor(private file: JsonFile<{ springerKey: string }>) {
    const stored = file.load()?.springerKey
    if (!stored) return
    try { this.value = safeStorage.decryptString(Buffer.from(stored, 'base64')) } catch { /* another user or computer: ask again */ }
  }

  set(value: string) {
    this.value = value
    const secure = safeStorage.isEncryptionAvailable() && !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
    this.temporary = value !== '' && !secure
    this.file.save({ springerKey: value && secure ? safeStorage.encryptString(value).toString('base64') : '' })
  }
}
