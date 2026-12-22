// How a reader window arranges two or three panes: the PDF, more copies of it, and the notes. Ported from App/Views/PaneLayout.swift.
export const LAYOUTS = {
  sideBySide: { panes: 2, title: 'Side by side', start: [0.5, 0.5] },
  stacked: { panes: 2, title: 'Top and bottom', start: [0.55, 0.5] },
  leftFull: { panes: 3, title: 'One left, two stacked on the right', start: [0.5, 0.5] },
  rightFull: { panes: 3, title: 'Two stacked on the left, one right', start: [0.5, 0.5] },
  bottomFull: { panes: 3, title: 'Two side by side, one below', start: [0.6, 0.5] },
  topFull: { panes: 3, title: 'One on top, two below', start: [0.55, 0.5] },
  columns: { panes: 3, title: 'Three columns', start: [1 / 3, 2 / 3] },
  rows: { panes: 3, title: 'Three rows', start: [1 / 3, 2 / 3] },
} as const satisfies Record<string, { panes: 2 | 3; title: string; start: readonly [number, number] }>
export type Layout = keyof typeof LAYOUTS
export const MOST_PANES = 3

export const layoutsFor = (panes: number) => (Object.keys(LAYOUTS) as Layout[]).filter((l) => LAYOUTS[l].panes === panes)

/** In fractions of the whole area. */
export interface Frame { left: number; top: number; right: number; bottom: number }
/** moves: which of the two positions. */
export interface Divider extends Frame { moves: 0 | 1; vertical: boolean }

const frame = (left: number, top: number, right: number, bottom: number): Frame => ({ left, top, right, bottom })
const upright = (moves: 0 | 1, x: number, top = 0, bottom = 1): Divider => ({ moves, vertical: true, ...frame(x, top, x, bottom) })
const level = (moves: 0 | 1, y: number, left = 0, right = 1): Divider => ({ moves, vertical: false, ...frame(left, y, right, y) })

export function framesOf(layout: Layout, [a, b]: readonly [number, number]): { panes: Frame[]; dividers: Divider[] } {
  switch (layout) {
    case 'sideBySide': return { panes: [frame(0, 0, a, 1), frame(a, 0, 1, 1)], dividers: [upright(0, a)] }
    case 'stacked': return { panes: [frame(0, 0, 1, a), frame(0, a, 1, 1)], dividers: [level(0, a)] }
    case 'leftFull': return { panes: [frame(0, 0, a, 1), frame(a, 0, 1, b), frame(a, b, 1, 1)], dividers: [upright(0, a), level(1, b, a, 1)] }
    case 'rightFull': return { panes: [frame(0, 0, a, b), frame(0, b, a, 1), frame(a, 0, 1, 1)], dividers: [upright(0, a), level(1, b, 0, a)] }
    case 'topFull': return { panes: [frame(0, 0, 1, a), frame(0, a, b, 1), frame(b, a, 1, 1)], dividers: [level(0, a), upright(1, b, a, 1)] }
    case 'bottomFull': return { panes: [frame(0, 0, b, a), frame(b, 0, 1, a), frame(0, a, 1, 1)], dividers: [level(0, a), upright(1, b, 0, a)] }
    case 'columns': return { panes: [frame(0, 0, a, 1), frame(a, 0, b, 1), frame(b, 0, 1, 1)], dividers: [upright(0, a), upright(1, b)] }
    case 'rows': return { panes: [frame(0, 0, 1, a), frame(0, a, 1, b), frame(0, b, 1, 1)], dividers: [level(0, a), level(1, b)] }
  }
}

const LEAST = 0.15
/** Keeps panes from getting too small. */
export function kept(layout: Layout, [a, b]: readonly [number, number]): [number, number] {
  const within = (x: number, low = LEAST, high = 1 - LEAST) => Math.max(low, Math.min(high, x))
  if (layout !== 'columns' && layout !== 'rows') return [within(a), within(b)]
  const first = within(a, LEAST, 1 - 2 * LEAST)
  return [first, within(b, first + LEAST)]
}

// Remembered on this computer, under the Mac app's names.
const layoutKey = (panes: number) => panes === 2 ? 'paneLayout2' : 'paneLayout3'
export function rememberedLayout(panes: number): Layout {
  const saved = localStorage.getItem(layoutKey(panes)) as Layout | null
  return saved && LAYOUTS[saved]?.panes === panes ? saved : panes === 2 ? 'sideBySide' : 'leftFull'
}
export const rememberLayout = (layout: Layout) => localStorage.setItem(layoutKey(LAYOUTS[layout].panes), layout)
export function rememberedPlaces(layout: Layout): [number, number] {
  const saved = (localStorage.getItem(`paneFractions.${layout}`) ?? '').split(',').map(Number)
  return kept(layout, saved.length === 2 && saved.every((n) => n > 0) ? saved as [number, number] : LAYOUTS[layout].start)
}
export const rememberPlaces = (layout: Layout, places: readonly [number, number]) => localStorage.setItem(`paneFractions.${layout}`, places.join(','))
