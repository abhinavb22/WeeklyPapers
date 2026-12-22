/** After this long without movement, the next swipe is a new one. */
const PAUSE = 150

/**
 * Keeps a trackpad swipe to its main direction, as macOS's own scroll views do. The browser says nothing about
 * where a swipe starts and ends, so a clear turn changes direction too: one swipe may begin while another coasts.
 */
export class AxisLock {
  private axis?: 'x' | 'y'
  private last = -Infinity
  /** Recent movement each way; older movement counts for less. */
  private x = 0
  private y = 0
  private travelled = 0

  /** What to scroll by, or undefined to leave it to the browser (a mouse wheel, which it animates). */
  move(e: { deltaX: number; deltaY: number; deltaMode: number; wheelDeltaY?: number; timeStamp: number }): { x: number; y: number } | undefined {
    if (e.timeStamp - this.last > PAUSE) {
      this.axis = undefined
      this.x = this.y = this.travelled = 0
    }
    this.last = e.timeStamp
    // A wheel turns by whole notches, straight up or down. A swipe can look like that for a moment, but not for long.
    if (!this.axis && (e.deltaMode !== 0 || (e.deltaX === 0 && e.deltaY !== 0 && !!e.wheelDeltaY && e.wheelDeltaY % 120 === 0))) return undefined
    this.x = this.x * 0.8 + Math.abs(e.deltaX)
    this.y = this.y * 0.8 + Math.abs(e.deltaY)
    this.travelled += Math.abs(e.deltaX) + Math.abs(e.deltaY)
    // The first few pixels are often sloppy, so the choice stays open for them.
    const turn = this.travelled < 12 ? 1 : 2.5
    if (!this.axis) this.axis = this.x > this.y ? 'x' : 'y'
    else if (this.axis === 'y' && this.x > this.y * turn) this.axis = 'x'
    else if (this.axis === 'x' && this.y > this.x * turn) this.axis = 'y'
    return this.axis === 'x' ? { x: e.deltaX, y: 0 } : { x: 0, y: e.deltaY }
  }
}
