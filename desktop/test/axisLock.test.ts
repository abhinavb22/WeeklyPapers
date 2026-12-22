import { describe, expect, it } from 'vitest'
import { AxisLock } from '../src/renderer/axisLock'

/** Moves 16 ms apart, then where the page ended up. */
function swipe(moves: [number, number][], lock = new AxisLock(), start = 0) {
  let x = 0, y = 0
  moves.forEach(([deltaX, deltaY], i) => {
    const by = lock.move({ deltaX, deltaY, deltaMode: 0, wheelDeltaY: deltaY * -3, timeStamp: start + i * 16 })!
    x += by.x
    y += by.y
  })
  return [x, y]
}
const repeat = (n: number, move: [number, number]) => Array.from({ length: n }, () => move)

describe('A trackpad swipe', () => {
  it('stays straight when it wavers', () => {
    expect(swipe([[1, 9], [-3, 14], [6, 17], [8, 11], [-5, 6], [2, 1]])).toEqual([0, 58])
    expect(swipe([[9, 2], [21, -8], [17, 7]])).toEqual([47, 0])
  })
  it('isn’t decided by a sloppy first pixel', () => {
    expect(swipe([[1, 0], [0, 4], [1, 12], [2, 20]])).toEqual([1, 36])
  })
  it('can change direction by a clear turn, or after a pause', () => {
    const [x, y] = swipe([...repeat(10, [0, 10]), ...repeat(15, [10, 1])])
    expect(x).toBeGreaterThan(80)
    expect(y).toBeLessThan(110)
    const lock = new AxisLock()
    swipe(repeat(10, [0, 10]), lock)
    expect(swipe([[7, 3]], lock, 1000)).toEqual([7, 0])
  })
  it('is recognised even if it starts like a mouse wheel', () => {
    const lock = new AxisLock()
    expect(lock.move({ deltaX: 0, deltaY: 40, deltaMode: 0, wheelDeltaY: -120, timeStamp: 0 })).toBeUndefined()
    expect(swipe([[4, 31], [-6, 40]], lock, 16)).toEqual([0, 71])
  })
  it('isn’t mistaken for a mouse wheel', () => {
    expect(new AxisLock().move({ deltaX: 0, deltaY: 100, deltaMode: 0, wheelDeltaY: -120, timeStamp: 0 })).toBeUndefined()
    expect(new AxisLock().move({ deltaX: 0, deltaY: 3, deltaMode: 1, wheelDeltaY: -120, timeStamp: 0 })).toBeUndefined()
  })
})
