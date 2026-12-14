import { random } from './math'
import type { WaterSurface } from './water-surface'

/** Ballistic spray from moving contacts. Positions stay in world space
 * when the boat turns or the ocean grid moves under the spray. */
export class WaterSpray {
  // XYZ, velocity XYZ, opacity, radius and a stable texture phase.
  readonly data = new Float32Array(1024 * 9)
  count = 0
  private credit = 0
  private rng = random(7319)

  clear() {
    this.count = this.credit = 0
    this.rng = random(7319)
  }

  emit(
    x: number,
    y: number,
    z: number,
    nx: number,
    nz: number,
    vx: number,
    vz: number,
    radius: number,
    speed: number,
    amount: number,
  ) {
    const p = this.data,
      rnd = this.rng
    // The solid keeps moving into the displaced water. Most of the
    // escaping spray fans out along its sides.
    const projection = (0.71 * speed) / (vx * vx + vz * vz)
    const dx = nx - vx * projection,
      dz = nz - vz * projection
    const inv = 1 / Math.hypot(dx, dz)
    this.credit += 102 * amount * radius * Math.min(1, (speed - 1) / 2)
    const n = Math.min(Math.floor(this.credit), p.length / 9 - this.count)
    this.credit -= Math.floor(this.credit)
    for (let i = 0; i < n; i++) {
      const k = this.count++ * 9
      const along = rnd(-0.58, 0.58) * radius
      const offset = rnd(0.31, 0.77) * radius
      const launch = Math.sqrt(Math.min(6, speed)) * rnd(1.13, 2.15)
      const fan = rnd(-0.67, 0.67)
      p[k] = x + nx * offset - nz * along
      p[k + 1] = y + rnd(0.025, 0.12)
      p[k + 2] = z + nz * offset + nx * along
      p[k + 3] = vx * 0.16 + dx * inv * launch * 0.92 - nz * fan
      p[k + 4] = launch * rnd(0.2, 0.62)
      p[k + 5] = vz * 0.16 + dz * inv * launch * 0.92 + nx * fan
      p[k + 6] = rnd(0.67, 1)
      p[k + 7] = rnd() < 0.44 ? -rnd(0.022, 0.069) : rnd(0.004, 0.014)
      p[k + 8] = rnd()
    }
  }

  advance(dt: number, surface: WaterSurface) {
    const p = this.data
    for (let i = 0; i < this.count;) {
      const k = i * 9
      p[k + 4] -= 9.81 * dt
      p[k] += dt * p[k + 3]
      p[k + 1] += dt * p[k + 4]
      p[k + 2] += dt * p[k + 5]
      p[k + 6] -= dt * 0.99
      const x = p[k],
        y = p[k + 1],
        z = p[k + 2]
      const level = surface.heightAt(x, z)
      if (level === undefined || y < level || p[k + 6] <= 0) {
        // The larger clumps seed the spreading arms of the wake.
        if (level !== undefined && y < level && p[k + 7] < 0 && p[k + 4] < 0)
          surface.disturb(x, z, 0.03, 0.33, 0.066)
        this.count--
        if (i !== this.count) p.copyWithin(k, this.count * 9, this.count * 9 + 9)
      } else i++
    }
  }
}
