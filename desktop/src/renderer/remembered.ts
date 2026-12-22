import { useState } from 'react'

/** Kept on this computer, under the Mac app's names, and shared by all windows. */
export function useRemembered<T extends string>(key: string, otherwise: T): [T, (value: T) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(key) as T | null ?? otherwise)
  return [value, (next) => { localStorage.setItem(key, next); setValue(next) }]
}
