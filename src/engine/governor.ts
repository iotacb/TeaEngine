import type { Quality } from './renderer'

export type Adjustment = { quality: Quality; scale: number }

/** Keep short hitches and background-tab gaps out of decisions. Use a much
 * longer recovery window so a momentary glance at a wall cannot cause a
 * resize loop. A sustained GPU or geometry bottleneck can also drop the
 * render tier, without changing the player's saved Automatic preference. */
export class Governor {
  private count = 0
  private time = 0
  private fast = 0
  private settle = 0
  private trial?: { ms: number; scale: number; passes: number }
  private plateau = 0
  constructor(readonly mobile: boolean) {}
  reset() {
    this.count = this.time = this.fast = 0
    this.settle = 0.85
    this.trial = undefined
    this.plateau = 0
  }
  sample(dt: number, scale: number, quality: Quality): Adjustment | undefined {
    if (!Number.isFinite(dt) || dt > 0.55 || dt < 0.002) return
    if (this.settle > 0) {
      this.settle -= dt
      return
    }
    this.count++
    this.time += Math.min(0.135, dt)
    if (this.time < 1.17 || this.count < 10) return
    const ms = (this.time * 1000) / this.count
    this.count = this.time = 0
    const slow = this.mobile ? 38.5 : 23.8
    if (ms > slow) {
      this.fast = 0
      // Presentation limits can be unrelated to the number of shader
      // invocations. Trial reductions over two complete windows, then
      // restore most detail if the frame time did not measurably improve.
      if (quality === 'compact' && ms < 100) {
        if (this.plateau && ms < this.plateau * 1.17) return
        this.plateau = 0
        if (this.trial) {
          const { ms: base, scale: initial, passes } = this.trial
          if (ms < base * 0.93 || ms > base * 1.12) this.trial = undefined
          else if (passes >= 2 || scale <= 0.55) {
            this.plateau = ms
            this.trial = undefined
            this.settle = 1
            return { quality, scale: Math.max(scale, initial * 0.94) }
          }
        }
        if (!this.trial && scale > 0.55) this.trial = { ms, scale, passes: 0 }
        if (this.trial) this.trial.passes++
      }
      this.settle = 0.68
      if (scale <= 0.7 && quality !== 'compact') {
        this.settle = 1.6
        return { quality: quality === 'balanced' ? 'compact' : 'balanced', scale }
      }
      const next = Math.max(0.55, scale - (ms > slow * 1.35 ? 0.17 : 0.09))
      if (next !== scale) return { quality, scale: next }
      return
    }
    this.trial = undefined
    this.plateau = 0
    this.fast = ms < (this.mobile ? 27 : 18.5) ? this.fast + 1 : 0
    if (this.fast >= 3 && scale < 1) {
      this.fast = 0
      this.settle = 0.74
      return { quality, scale: Math.min(1, scale + 0.06) }
    }
  }
}
