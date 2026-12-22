import type { KeyboardEvent } from 'react'

/** The draggable edge of a pane. side: which side of the pane it's on. */
export function Edge({ side, label, width, min, max, resize }: { side: 'left' | 'right'; label: string; width: number; min: number; max: number; resize: (width: number) => void }) {
  const set = (to: number) => resize(Math.round(Math.max(min, Math.min(max, to))))
  const wider = side === 'left' ? 'ArrowLeft' : 'ArrowRight', narrower = side === 'left' ? 'ArrowRight' : 'ArrowLeft'
  return (
    <div className={`edge ${side}`} role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={width} aria-valuemin={min} aria-valuemax={max} tabIndex={0}
      onKeyDown={(e: KeyboardEvent) => { if (e.key === wider) set(width + 20); if (e.key === narrower) set(width - 20) }}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
        const pane = e.currentTarget.parentElement!.getBoundingClientRect()
        set(side === 'left' ? pane.right - e.clientX : e.clientX - pane.left)
      }} />
  )
}
