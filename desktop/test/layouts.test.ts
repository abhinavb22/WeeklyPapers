import { expect, it } from 'vitest'
import { framesOf, kept, LAYOUTS, layoutsFor, type Layout } from '../src/renderer/layouts'

it('fill the window without overlapping', () => {
  for (const layout of Object.keys(LAYOUTS) as Layout[]) {
    const { panes, dividers } = framesOf(layout, LAYOUTS[layout].start)
    expect(panes).toHaveLength(LAYOUTS[layout].panes)
    expect(dividers).toHaveLength(LAYOUTS[layout].panes - 1)
    expect(panes.reduce((sum, p) => sum + (p.right - p.left) * (p.bottom - p.top), 0)).toBeCloseTo(1)
    for (const [i, a] of panes.entries()) for (const b of panes.slice(i + 1)) expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true)
  }
  expect([layoutsFor(2).length, layoutsFor(3).length]).toEqual([2, 6])
})

it('keep every pane a usable size', () => {
  expect(kept('sideBySide', [0.02, 0.5])).toEqual([0.15, 0.5])
  expect(kept('columns', [0.8, 0.2])[0]).toBeCloseTo(0.7)
  expect(kept('columns', [0.8, 0.2])[1]).toBeCloseTo(0.85)
})
