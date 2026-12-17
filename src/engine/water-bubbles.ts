import { random, TAU } from './math'
import type { WaterSurface } from './water-surface'

/** Buoyant air pockets. The live prefix of the buffer is also the GPU
 * instance stream. Keep a separate seed so aeration cannot alter rainfall. */
export class WaterBubbles {
  readonly data = new Float32Array(1536 * 4)
  count = 0
  private rng = random(4283)
  private credit = 0

  clear() {
    this.count = this.credit = 0
    this.rng = random(4283)
  }

  emit(body: WaterSurface, x: number, y: number, z: number, count: number, spread: number) {
    const p = this.data,
      rnd = this.rng
    const before = this.count
    const n = Math.min(count, p.length / 4 - before)
    for (let i = 0; i < n; i++) {
      const a = rnd() * TAU,
        r = Math.sqrt(rnd()) * spread
      const u = x + r * Math.cos(a),
        v = z + r * Math.sin(a)
      const top = body.heightAt(u, v)
      if (top === undefined) continue
      const bottom = body.seabed?.(u, v) ?? body.restLevel - body.depth
      const size = 0.0025 + rnd() ** 3 * 0.018
      const h = Math.max(bottom + size, y + rnd(-0.45, 0.45) * spread)
      if (h + size >= top) continue
      const k = this.count++ * 4
      p[k] = u
      p[k + 1] = h
      p[k + 2] = v
      p[k + 3] = size
    }
    return this.count - before
  }

  advance(dt: number, body: WaterSurface) {
    const p = this.data
    for (const { plume } of body.falls) {
      if (plume.energy < 0.01) continue
      this.credit += dt * Math.min(140, 62 * Math.sqrt(plume.energy)) * body.bubbles
      const n = Math.floor(this.credit)
      this.credit -= n
      if (n) this.emit(body, plume.x, body.level - Math.min(0.7, body.depth * 0.8), plume.z, n, 0.52)
    }
    for (let i = 0; i < this.count;) {
      const k = i * 4,
        radius = p[k + 3]
      const phase = radius * 8500 + body.time * (6 + radius * 198)
      const x = (p[k] += dt * (0.035 + 0.097 * Math.cos(phase)))
      const y = (p[k + 1] += dt * (0.17 + 10 * radius))
      const z = (p[k + 2] += dt * 0.084 * Math.sin(phase * 0.83))
      const h = body.heightAt(x, z)
      if (h === undefined || y + radius >= h || (body.seabed && y < body.seabed(x, z))) {
        this.count--
        if (i !== this.count) p.copyWithin(k, this.count * 4, this.count * 4 + 4)
      } else i++
    }
  }
}
