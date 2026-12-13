import type { TeaRenderer } from './renderer'

export type FrameReport = {
  frames: number
  fps: number
  p95Ms: number
  averageCalls: number
  averageTriangles: number
  resolution: number[]
  quality: string
  hdr: boolean
}

const rounded = (x: number) => Math.round(x * 100) / 100
/** Summarize actual frame intervals, including presentation delays.
 * Use animation frame timestamps, not the clamped physics interval. */
export class FrameMeter {
  private elapsed = 0
  private calls = 0
  private triangles = 0
  private readonly intervals: number[] = []
  private last?: TeaRenderer['stats']
  get count() {
    return this.intervals.length
  }
  clear() {
    this.intervals.length = this.elapsed = this.calls = this.triangles = 0
    this.last = undefined
  }
  add(milliseconds: number, previous: TeaRenderer['stats']) {
    if (!(milliseconds > 0 && Number.isFinite(milliseconds))) return
    this.intervals.push(milliseconds)
    this.elapsed += milliseconds
    this.calls += previous.calls
    this.triangles += previous.triangles
    this.last = previous
  }
  finish(): FrameReport {
    const n = this.count
    if (!this.last) throw Error('No frame intervals recorded')
    const sorted = this.intervals.slice().sort((a, b) => a - b)
    const { resolution, quality, hdr } = this.last
    return {
      frames: n,
      fps: rounded((1000 * n) / this.elapsed),
      p95Ms: rounded(sorted[Math.ceil(0.95 * n) - 1]),
      averageCalls: Math.round(this.calls / n),
      averageTriangles: Math.round(this.triangles / n),
      resolution: [...resolution],
      quality,
      hdr,
    }
  }
}
