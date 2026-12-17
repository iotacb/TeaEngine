import { clamp, random, TAU } from './math'
import type { WaterSurface } from './water-surface'
import type { WaterVolume } from './water-volume'

/** Ballistic spray from moving contacts. Positions stay in world space
 * when the boat turns or the ocean grid moves under the spray. */
export class WaterSpray {
  // XYZ, velocity XYZ, opacity, radius and a stable texture phase.
  readonly data = new Float32Array(4096 * 9)
  count = 0
  // A fan shares its initial position and velocity with the liquid
  // sheet that stretches between the leading drops. The last three
  // values are emission time, half width and a phase for the rim.
  readonly sheets = new Float32Array(192 * 9)
  sheetCount = 0
  hasLiquid = false
  private credit = 0
  private fans = 0
  private breaking = 0
  private sequence = 0
  private rng = random(7319)

  clear() {
    this.count = this.credit = this.sheetCount = this.sequence = this.fans = this.breaking = 0
    this.hasLiquid = false
    this.rng = random(7319)
  }

  // Distribute bursts along the moving, tapered intersection in
  // proportion to the amount of water crossing it in this step.
  exchange(body: WaterSurface, drop: WaterVolume, fraction: number) {
    // At first touch the contact radius expands fastest. A thin jet
    // escapes ahead of the descending cap before much volume has entered.
    const first = fraction === 0
    const entering = fraction >= 0
    const [x, y, z] = drop.position
    const [vx, vy, vz] = drop.velocity
    const [rx, ry, rz] = drop.radii
    const [bx, bz, shear, taper] = drop.bend
    const h = clamp((drop.waterline - y) / ry, -1, 1)
    const size = Math.min(2.6, drop.radius)
    const speed = Math.min(8, Math.abs(vy)) * Math.min(1, Math.sqrt(Math.min(size, body.depth) / 0.72))
    const flux = Math.abs(fraction) * size * Math.min(1.25, Math.max(0, speed - 0.38) / 4.4)
    const lead = entering ? Math.max(0, -h) : 0
    const wash = Math.min(0.52, speed * 0.082) * Math.min(1, size) * (1 - h * h)
    this.fans += first
      ? size * clamp((speed - 1) * 2.4, 0, 10)
      : flux * (entering ? 53 * (0.32 + (1.45 * drop.emerged) / drop.volume) : 64)
    const n = Math.floor(this.fans)
    this.fans -= n
    const rnd = this.rng
    for (let i = 0; i < n; i++) {
      const a = ++this.sequence * 2.399963 + rnd(-0.15, 0.15)
      const nx = Math.cos(a),
        nz = Math.sin(a)
      // The collision drives water partway up the advancing face.
      // Eject at that section so the spreading mass cannot swallow
      // the entire crown underneath itself on the following step.
      const runup = wash * rnd(0.23, 1) * (entering ? 1 : 0.48)
      const section = clamp(h + runup / ry, -1, 1)
      const contact = Math.sqrt((1 + drop.joint) ** 2 - section * section)
      const ring = contact * rnd(0.95, 1.07) + lead * 0.12
      const u = ring * nx,
        v = ring * nz
      const k = section * section - 0.2
      const px = x + rx * (u * (1 + taper * section) + bx * k + shear * (v * v - 0.2))
      const pz = z + rz * (v / (1 + taper * section) + bz * k)
      const surface = body.heightAt(px, pz)
      // The footprint may straddle the wall. Let the part striking
      // the deck spread there without emitting bubbles in dry cells.
      const floor = entering && surface === undefined ? body.rim?.floor : undefined
      const impact = surface ?? floor?.elevationAt(px, pz)
      if (impact === undefined || (floor && Math.abs(y - impact) > ry)) continue
      const skew = 0.17 * Math.sin(5 * a + x) + 0.11 * Math.sin(8 * a + z)
      const width = Math.min(0.46, size * rnd(0.07, 0.25))
      const out = speed * (first ? rnd(1.23, 1.91) : entering ? rnd(0.32, 0.84) + lead * 0.57 : rnd(0.24, 0.94))
      const up = Math.min(6.52, speed * (rnd(0.51, 1.04) + skew + 0.29 * lead) * (entering ? 1 : 1.65))
      this.fan(
        body.time,
        px,
        Math.max(impact, drop.waterline + runup),
        pz,
        nx * out + vx * 0.46,
        up,
        nz * out + vz * 0.46,
        width,
      )
      if (surface === undefined) {
        floor?.pour(px, pz, 1.3 * width * width)
        continue
      }
      body.disturb(px, pz, Math.min(0.63, 0.079 * speed), width * 1.33, 0.046 * speed)
      if (body.bubbles && speed > 1.2) {
        const depth = Math.min(0.76 * body.depth, size * rnd(0.31, 1.23))
        body.aerate([px, surface - depth, pz], Math.ceil(body.bubbles * speed * 0.83), width * 1.36)
      }
    }
  }

  crest(time: number, x: number, y: number, z: number, rise: number, areaTime: number) {
    this.breaking += 58 * (rise - 1) * areaTime
    if (this.breaking < 1) return
    this.breaking %= 1
    const rnd = this.rng
    const a = rnd() * TAU,
      out = Math.min(3.2, rise * rnd(0.19, 0.86))
    const up = Math.min(5.35, rise * rnd(1.11, 1.78))
    this.fan(time, x, y, z, Math.cos(a) * out, up, Math.sin(a) * out, rnd(0.08, 0.24))
  }

  overflow(time: number, x: number, y: number, z: number, nx: number, nz: number, speed: number) {
    const rnd = this.rng
    const out = speed * rnd(0.75, 1.74),
      side = speed * rnd(-0.45, 0.45)
    this.fan(time, x, y, z, nx * out - nz * side, speed * rnd(0.49, 1.27), nz * out + nx * side, rnd(0.11, 0.24))
  }

  private fan(time: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, width: number) {
    const rnd = this.rng
    const speed = Math.hypot(vx, vz)
    const nx = vx / Math.max(0.01, speed),
      nz = vz / Math.max(0.01, speed)
    if (width > 0.085 && vy > 1.1 && this.sheetCount < this.sheets.length / 9) {
      const s = this.sheetCount++ * 9
      this.sheets.set([x, y, z, vx, vy, vz, time, width, rnd() * TAU], s)
    }
    const p = this.data
    const n = Math.min(4 + Math.floor(width * 69), p.length / 9 - this.count)
    if (n) this.hasLiquid = true
    for (let i = 0; i < n; i++) {
      const k = this.count++ * 9
      const edge = rnd(-1, 1),
        scatter = rnd(0.61, 1.22)
      const side = speed * (0.35 * edge + rnd(-0.19, 0.19))
      const r = (0.003 + 0.023 * rnd() ** 4) * Math.min(1, 0.29 + 2.7 * width)
      p[k] = x - nz * edge * width
      p[k + 1] = y + rnd(0.02, 0.1)
      p[k + 2] = z + nx * edge * width
      p[k + 3] = vx * scatter - nz * side
      p[k + 4] = vy * rnd(0.67, 1.19)
      p[k + 5] = vz * scatter + nx * side
      p[k + 6] = 1
      p[k + 7] = rnd() < 0.31 ? -r * 2.35 : r
      // Separate liquid ejecta from short-lived hull spray.
      p[k + 8] = 1 + rnd()
    }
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
    // The thin film breaks into separate droplets well before the
    // longest ballistic trajectory ends. Its droplets keep moving.
    const sheets = this.sheets
    let remaining = 0
    for (let k = 0; k < this.sheetCount * 9; k += 9) {
      if (surface.time - sheets[k + 6] >= Math.min(0.85, 0.13 * sheets[k + 4] + 0.06)) continue
      if (remaining !== k) sheets.copyWithin(remaining, k, k + 9)
      remaining += 9
    }
    this.sheetCount = remaining / 9
    this.hasLiquid = false
    const p = this.data
    for (let i = 0; i < this.count;) {
      const k = i * 9
      const liquid = p[k + 8] >= 1
      if (liquid) {
        const drag = 1 / (1 + dt * (0.12 + 0.0048 / Math.abs(p[k + 7])))
        p[k + 3] *= drag
        p[k + 4] *= drag
        p[k + 5] *= drag
      }
      p[k + 4] -= 9.81 * dt
      p[k] += dt * p[k + 3]
      p[k + 1] += dt * p[k + 4]
      p[k + 2] += dt * p[k + 5]
      p[k + 6] -= dt * (liquid ? 0.33 : 0.99)
      const x = p[k],
        y = p[k + 1],
        z = p[k + 2]
      const level = surface.heightAt(x, z)
      const floor = level === undefined ? surface.rim?.floor : undefined
      const ground = floor?.elevationAt(x, z)
      if (y < (level ?? ground ?? (liquid ? surface.restLevel : Infinity)) || p[k + 6] <= 0) {
        const r = Math.abs(p[k + 7])
        if (floor && ground !== undefined && y < ground && p[k + 8] < 2) {
          floor.pour(x, z, Math.min(0.087, 1800 * r ** 3))
          // A fast clump breaks into fine spray once on hard ground.
          // Reuse the slot, so a secondary hit cannot wet the floor twice.
          if (r > 0.016 && p[k + 4] < -1) {
            this.hasLiquid = true
            p[k + 1] = ground + 0.006
            p[k + 3] *= 0.51
            p[k + 4] = Math.min(1.73, -p[k + 4] * this.rng(0.12, 0.39))
            p[k + 5] *= 0.51
            p[k + 6] = 0.62
            p[k + 7] = r * 0.51
            p[k + 8] = 2 + this.rng()
            i++
            continue
          }
        }
        // The larger clumps seed the spreading arms of the wake.
        if (level !== undefined && y < level && p[k + 4] < 0) {
          if (liquid && r > 0.019) {
            const kick = Math.min(0.61, -p[k + 4] * r * 1.77)
            surface.disturb(x, z, kick, 0.082 + 3.35 * r, 0.67 * kick)
          } else if (!liquid && p[k + 7] < 0) surface.disturb(x, z, 0.03, 0.33, 0.066)
        }
        this.count--
        if (i !== this.count) p.copyWithin(k, this.count * 9, this.count * 9 + 9)
      } else {
        if (liquid) this.hasLiquid = true
        i++
      }
    }
  }
}
