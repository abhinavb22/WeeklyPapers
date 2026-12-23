// The parts Settings is made of: what SwiftUI's grouped Form has, drawn the same way.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Settings } from '../core/settings'
import { Icon, type IconName } from './Icon'

export const change = (settings: Partial<Settings>) => void window.api.weekly.change(settings)

/** A title, a rounded box of rows, and small print under it. */
export const Section = ({ title, footer, children }: { title?: string; footer?: ReactNode; children: ReactNode }) => (
  <section aria-label={title}>{title && <h2>{title}</h2>}<div className="form-card">{children}</div>{footer && <footer>{footer}</footer>}</section>
)
export const Row = ({ label, children }: { label: string; children?: ReactNode }) => <div className="row"><span className="form-label">{label}</span>{children}</div>

export const Switch = ({ label, on, set, disabled, className = 'row' }: { label: string; on: boolean; set: (on: boolean) => void; disabled?: boolean; className?: string }) => (
  <label className={className} style={className === 'row' ? undefined : { display: 'flex' }}><span className="form-label form-spring">{label}</span><input type="checkbox" role="switch" className="switch" checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} /></label>
)
export const Check = ({ label, on, set }: { label: string; on: boolean; set: (on: boolean) => void }) => (
  <label className="choice"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />{label}</label>
)
export function Radios<T extends string>({ label, options, value, set }: { label: string; options: Record<T, string>; value: T; set: (value: T) => void }) {
  return (
    <div className="radios" role="radiogroup" aria-label={label}>
      {(Object.keys(options) as T[]).map((o) => <label className="choice" key={o}><input type="radio" name={label} checked={o === value} onChange={() => set(o)} />{options[o]}</label>)}
    </div>
  )
}
export const Popup = ({ label, id, value, set, insert, children }: { label: string; id?: string; value: string | number; set: (value: string) => void; insert?: boolean; children: ReactNode }) => (
  <span className={insert ? 'popup insert' : 'popup'}><select id={id} aria-label={label} value={value} onChange={(e) => set(e.target.value)}>{children}</select><Icon name={insert ? 'down' : 'updown'} /></span>
)
export const Bare = ({ icon, title, label, onClick, disabled }: { icon: IconName; title: string; label?: string; onClick: () => void; disabled?: boolean }) => (
  <button type="button" className="bare" title={title} aria-label={label ?? title} disabled={disabled} onClick={onClick}><Icon name={icon} /></button>
)
export const Note = ({ icon, className = '', children }: { icon: IconName; className?: string; children: ReactNode }) => <div className={`with-icon ${className}`} role="status"><Icon name={icon} /><span>{children}</span></div>

/** Saves when you leave the field or close Settings, so topics aren't looked up at every keystroke. */
export function useDraft(value: string, commit: (value: string) => void) {
  const [draft, setDraft] = useState(value)
  const latest = useRef({ draft, value, commit })
  useEffect(() => { latest.current = { draft, value, commit } })
  const save = () => { const now = latest.current; if (now.draft !== now.value) now.commit(now.draft) }
  useEffect(() => {
    window.addEventListener('beforeunload', save)
    return () => { window.removeEventListener('beforeunload', save); save() }
  }, [])
  return { value: draft, onChange: (e: { target: { value: string } }) => setDraft(e.target.value), onBlur: save }
}

/** "2 hours ago" */
export function ago(at: number): string {
  const minutes = Math.round((at - Date.now()) / 60_000), format = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  return minutes > -60 ? format.format(minutes, 'minute') : minutes > -1440 ? format.format(Math.round(minutes / 60), 'hour') : format.format(Math.round(minutes / 1440), 'day')
}
