import { clamp, random, TAU } from './math'
import type { V2, V3 } from './types'

import { WaterfallSimulation, type Waterfall } from './waterfall'
import { WaterSpray } from './water-spray'

export interface WaterOptions {
  center: V3
  /** Width and length of the interactive area in metres. */
  size: V2
  /** Cells on the longer axis. The other axis follows the aspect ratio. */
  resolution?: number
  /** Extend swell beyond the interactive grid and absorb outgoing ripples. */
  ocean?: boolean
  /** Static bed elevation in world metres. Enables breaking waves on an ocean. */
  seabed?: (x: number, z: number) => number
  /** Static shoreline or obstacle mask evaluated once in world coordinates. */
  contains?: (x: number, z: number) => boolean
  /** Peak combined swell in metres and travel direction in XZ radians. */
  swell?: number
  direction?: number
  /** Ripple speed in m/s and velocity damping per second. */
  speed?: number
  damping?: number
  /** Maximum depth for foot contacts and local wave scale, in metres. */
  depth?: number
  /** Linear deep water tint and transmission distance in metres. */
  color?: V3
  clarity?: number
  waterfalls?: Waterfall[]
}

function positive(value: number, name: string) {
  if (!Number.isFinite(value) || value <= 0) throw RangeError('Invalid water ' + name)
  return value
}

// Wavelength (m at full scale), heading offset, fraction of swell and phase.
// Adjacent bands cross at different angles. Close wavelengths beat against
// each other to form groups with stretches of quieter water between them.
// The fractions in each spectrum sum to one, keeping swell a height bound.
const openWaves = [
  [14.3, 0.12, 0.225, 1.25],
  [11.7, -0.36, 0.16, 4.7],
  [8.2, 0.86, 0.14, 2.95],
  [6.12, -0.72, 0.114, 5.86],
  [5.08, 0.29, 0.098, 0.34],
  [4.52, 1.24, 0.073, 3.03],
  [3.8, -0.39, 0.058, 2.18],
  [3.05, -0.99, 0.045, 4.34],
  [2.52, 0.48, 0.034, 0.69],
  [2.14, 0.03, 0.023, 5.72],
  [1.71, -1.61, 0.017, 1.66],
  [1.33, 1.16, 0.013, 3.8],
]
// A dominant shoreward train drives the shoaling and breaking front.
const surfWaves = [
  [13, 0, 0.46, 0],
  [7.3, 0.73, 0.28, 1.7],
  [4.1, -0.51, 0.17, 3.4],
  [2.3, 1.32, 0.09, 5.1],
]

// Each texel stores local displacement, vertical velocity, foam and wet mask.
// The same grid is sampled by game code and fetched by the vertex shader.
const H = 0,
  V = 1,
  F = 2,
  W = 3
const unwashed = -10

/** A damped 2D wave equation over a local grid, plus travelling deep-water
 * waves that continue outside the grid. All dimensions are in metres. */
export class WaterSurface {
  readonly level: number
  readonly width: number
  readonly length: number
  readonly depth: number
  readonly ocean: boolean
  readonly seabed?: WaterOptions['seabed']
  readonly color: V3
  readonly clarity: number
  readonly swell: number
  readonly columns: number
  readonly rows: number
  readonly dx: number
  readonly dz: number
  private left: number
  private back: number
  get minX() {
    return this.left
  }
  get minZ() {
    return this.back
  }
  private clock = 0
  get time() {
    return this.clock
  }
  /** @internal */
  readonly waves: Float32Array
  private readonly oscillators: { phase: number; omega: number }[] = []
  /** @internal Recent point contacts for sub-cell capillary detail. */
  readonly rings = new Float32Array(8 * 4)
  /** @internal Launch height sampled before each contact. */
  readonly launchHeights = new Float32Array(8)
  /** @internal */
  ringCount = 0
  /** @internal */
  readonly cells: Float32Array
  /** @internal The texture can be reused between steps and during stills. */
  revision = 0
  /** @internal Simulation time of the last wash over each sand sample. */
  readonly lastWash?: Float32Array
  /** @internal Updated independently of the sleeping wave grid. */
  washRevision = 0
  private nextWash = 0
  private active = false
  readonly falls: readonly WaterfallSimulation[]
  /** @internal Allocated on the first breaking hull contact. */
  spray?: WaterSpray
  readonly speed: number
  private readonly damping: number
  private readonly step: number
  private remainder = 0
  private drops = 0
  private foamBuffer?: Float32Array
  private foamElapsed = 0
  private rng = random(5519)

  constructor(options: WaterOptions) {
    const { center, size, resolution = 112, direction = 0, contains } = options
    if (!center.every(Number.isFinite) || !Number.isFinite(direction)) throw RangeError('Invalid water pose')
    if (!Number.isInteger(resolution) || resolution < 8 || resolution > 384)
      throw RangeError('Use 8 to 384 water cells')
    this.level = center[1]
    this.width = positive(size[0], 'width')
    this.length = positive(size[1], 'length')
    this.left = center[0] - this.width / 2
    this.back = center[2] - this.length / 2
    this.ocean = options.ocean ?? false
    this.seabed = options.seabed
    if (this.seabed && !this.ocean) throw Error('Use seabed on an ocean and contains on a basin')
    if (this.ocean && contains) throw Error('A moving ocean grid cannot have a fixed mask')
    this.depth = positive(options.depth ?? 1, 'depth')
    this.color = [...(options.color ?? [0.012, 0.17, 0.21])]
    this.clarity = positive(options.clarity ?? 2.4, 'clarity')
    this.swell = options.swell ?? 0
    if (!Number.isFinite(this.swell) || this.swell < 0 || !this.color.every(v => Number.isFinite(v) && v >= 0))
      throw RangeError('Invalid water swell or color')
    this.speed = positive(options.speed ?? Math.min(3.2, Math.sqrt(9.81 * this.depth)), 'speed')
    this.damping = positive(options.damping ?? 1.15, 'damping')
    const scale = resolution / Math.max(this.width, this.length)
    this.columns = Math.max(2, Math.round(scale * this.width)) + 1
    this.rows = Math.max(2, Math.round(scale * this.length)) + 1
    this.dx = this.width / (this.columns - 1)
    this.dz = this.length / (this.rows - 1)
    // Keep the 2D Courant number below one, including for non-square cells.
    const hz = Math.max(60, Math.ceil(1.2 * this.speed * Math.hypot(1 / this.dx, 1 / this.dz)))
    if (hz > 480) throw RangeError('Reduce water resolution or wave speed for this area')
    this.step = 1 / hz
    this.cells = new Float32Array(4 * this.columns * this.rows)
    if (this.seabed) this.lastWash = new Float32Array(this.columns * this.rows).fill(unwashed)
    for (let j = 0; j < this.rows; j++)
      for (let i = 0; i < this.columns; i++) {
        let coverage = this.coverage(this.left + i * this.dx, this.back + j * this.dz)
        if (contains) {
          // Store fractional shore coverage for the fragment shader. Only
          // cells with a majority of wet subsamples participate in the solve.
          coverage = 0
          for (let a = -1; a <= 1; a++)
            for (let b = -1; b <= 1; b++)
              if (contains(this.left + (i + a / 3) * this.dx, this.back + (j + b / 3) * this.dz)) coverage += 1 / 9
        }
        this.cells[4 * (j * this.columns + i) + W] = coverage
      }

    // kx, kz, amplitude, phase. Compress the short end smoothly instead
    // of forcing all short waves to the same wavelength on coarse grids.
    const spectrum = this.seabed ? surfWaves : openWaves
    const count = this.swell ? spectrum.length : 1
    this.waves = new Float32Array(4 * count)
    const lengthScale = Math.max(this.seabed ? 0.96 : this.ocean ? 0.56 : 0.21, this.swell * 1.65)
    const minimum = 4 * Math.max(this.dx, this.dz)
    for (let i = 0; i < count; i++) {
      const [length, offset, weight, phase] = spectrum[i]
      const angle = direction + offset
      const wavelength = this.seabed
        ? Math.max(minimum, length * lengthScale)
        : Math.hypot(minimum, length * lengthScale)
      const k = TAU / wavelength
      this.waves.set([Math.cos(angle) * k, Math.sin(angle) * k, this.swell * weight, phase], 4 * i)
      this.oscillators.push({ phase, omega: Math.sqrt(9.81 * k) })
    }
    this.falls = (options.waterfalls ?? []).map(options => new WaterfallSimulation(options, this.level))
  }

  // The beach mask also carries signed depth in swell units. The solver
  // stops above the highest run-up. The mesh meets the actual bed.
  private coverage(x: number, z: number) {
    if (!this.seabed) return 1
    return clamp(1 + (0.5 * (this.level - this.seabed(x, z))) / Math.max(0.05, this.swell), 0, 4)
  }

  private sample(x: number, z: number, channel: number) {
    const u = (x - this.left) / this.dx,
      v = (z - this.back) / this.dz
    if (u < 0 || v < 0 || u > this.columns - 1 || v > this.rows - 1) return 0
    const i = Math.min(Math.floor(u), this.columns - 2),
      j = Math.min(Math.floor(v), this.rows - 2)
    const a = u - i,
      b = v - j,
      p = (i + j * this.columns) * 4 + channel,
      q = p + this.columns * 4
    const c = this.cells
    return (c[p] * (1 - a) + c[p + 4] * a) * (1 - b) + (c[q] * (1 - a) + c[q + 4] * a) * b
  }

  contains(x: number, z: number) {
    return this.heightAt(x, z) !== undefined
  }

  /** World-space surface elevation. Dry points have no elevation. */
  heightAt(x: number, z: number) {
    if (!Number.isFinite(x) || !Number.isFinite(z) || (!this.ocean && this.sample(x, z, W) < 0.5)) return undefined
    const height = this.level + this.sample(x, z, H)
    const bed = this.seabed?.(x, z) ?? -Infinity
    const elevation = height + this.swellAt(x, z, this.level - bed)
    return elevation > bed ? elevation : undefined
  }

  private swellAt(x: number, z: number, depth: number) {
    if (!this.swell) return 0
    const w = this.waves
    const shoal = clamp(1 - depth / Math.max(0.15, this.swell * 3))
    let sum = 0
    for (let i = 0; i < w.length; i += 4) {
      const phase = w[i] * x + w[i + 1] * z + w[i + 3]
      let wave = Math.sin(phase)
      if (shoal)
        wave +=
          shoal * (i === 0 ? 0.26 + 0.54 * wave + 0.43 * wave * wave - 0.47 * Math.sin(2 * phase) : -0.64 * wave)
      sum += w[i + 2] * wave
    }
    // Keep the energy of the crossing waves without exceeding the peak
    // when they align. The vertex shader also applies the derivative.
    return this.seabed ? sum : sum * (1.36 - 0.36 * (sum / this.swell) ** 2)
  }

  foamAt(x: number, z: number) {
    return this.contains(x, z) ? this.sample(x, z, F) : 0
  }

  /** Move an open-water interaction grid in whole cells, preserving the
   * world positions of existing wakes. Distant swell is independent of it. */
  follow(x: number, z: number) {
    if (!this.ocean || !Number.isFinite(x) || !Number.isFinite(z))
      throw Error('Follow needs an ocean and a finite position')
    const sx = Math.round((x - this.left - this.width / 2) / this.dx)
    const sz = Math.round((z - this.back - this.length / 2) / this.dz)
    if (!sx && !sz) return
    const { cells, rows, columns, lastWash } = this
    this.revision++
    if (lastWash) this.washRevision++
    const start = Math.max(0, -sx),
      end = Math.min(columns, columns - sx)
    for (let j = 0; j < rows; j++) {
      const row = sz >= 0 ? j : rows - j - 1
      const from = row + sz,
        p = row * columns
      const valid = from >= 0 && from < rows && end > start
      if (valid) {
        const source = from * columns + sx
        cells.copyWithin(4 * (p + start), 4 * (source + start), 4 * (source + end))
        lastWash?.copyWithin(p + start, source + start, source + end)
      }
      for (let i = 0; i < columns; i++) {
        if (valid && i >= start && i < end) continue
        const k = 4 * (p + i)
        cells[k] = cells[k + V] = cells[k + F] = 0
        if (lastWash) lastWash[p + i] = unwashed
        if (this.seabed)
          cells[k + W] = this.coverage(this.left + (i + sx) * this.dx, this.back + (row + sz) * this.dz)
      }
    }
    this.left += sx * this.dx
    this.back += sz * this.dz
  }

  /** Push the centre down and the rim up. Subtract the discrete mean so
   * repeated impacts, including against a wall, cannot drain a basin. */
  disturb(x: number, z: number, strength = 1, radius = 0.24, foam = 0) {
    return this.impulse(x, z, strength, radius, foam, true)
  }

  private impulse(x: number, z: number, strength: number, radius: number, foam: number, splash: boolean) {
    const height = this.heightAt(x, z)
    if (![strength, radius, foam].every(Number.isFinite) || radius <= 0 || height === undefined) return false
    const r = Math.max(radius, 1.85 * Math.max(this.dx, this.dz))
    const kick = clamp(strength, -6, 6) * Math.min(1, this.depth * 3)
    if (!this.redistribute(x, z, r, 4 * kick, foam)) return false
    if (splash && Math.abs(strength) >= 0.85 && (radius <= 0.6 || this.ocean)) {
      if (this.ringCount === 8) {
        this.rings.copyWithin(0, 4)
        this.launchHeights.copyWithin(0, 1)
        this.ringCount--
      }
      this.launchHeights[this.ringCount] = height
      this.rings.set([x, z, this.clock, Math.min(1, Math.abs(strength) * 0.34)], 4 * this.ringCount++)
    }
    return true
  }

  /** Emit a continuous wake from a moving point, using velocity in m/s.
   * Pass the current position. Subdivide long strokes at low frame rates. */
  wake(x: number, z: number, vx: number, vz: number, width: number, dt: number, strength = 1) {
    const speed = Math.hypot(vx, vz)
    if (!Number.isFinite(speed + width + dt + strength) || speed < 0.01 || width <= 0 || dt <= 0 || strength <= 0)
      return
    const distance = speed * Math.min(dt, 0.125)
    const n = Math.min(32, Math.ceil(distance / (0.32 * width)))
    const energy = (Math.min(1.5, speed / 4) * distance * strength) / (n * width)
    for (let i = 0; i < n; i++) {
      const t = (i * distance) / (n * speed)
      this.impulse(x - vx * t, z - vz * t, 3.6 * energy, width, 1.1 * energy, false)
    }
  }

  /** Push water away from a moving solid. Supply a submerged point, its
   * horizontal velocity, outward XZ normal, contact radius and seconds. */
  push([x, y, z]: V3, [vx, vz]: V2, [nx, nz]: V2, radius: number, dt: number) {
    const length = Math.hypot(nx, nz)
    if (!Number.isFinite(x + y + z + vx + vz + length + radius + dt) || !length || radius <= 0 || dt <= 0) return
    nx /= length
    nz /= length
    const speed = vx * nx + vz * nz
    if (speed <= 0.01) return
    const r = Math.max(radius, 1.85 * Math.max(this.dx, this.dz))
    const duration = Math.min(dt, 0.125)
    const n = Math.min(32, Math.ceil((Math.hypot(vx, vz) * duration) / (0.35 * r)))
    for (let i = 0; i < n; i++) {
      const lag = ((i + 0.5) * duration) / n
      const cx = x - vx * lag,
        cz = z - vz * lag
      const height = this.heightAt(cx, cz)
      if (height === undefined || height <= y) continue
      const wet = clamp((height - y) / (0.55 * r))
      const amount = (wet * Math.min(1, speed / 2.5) * Math.min(speed, 7) * duration) / (r * n)
      if (!this.redistribute(cx, cz, r, 3.5 * amount, 1.14, nx, nz)) continue
      if (speed > 1) {
        const crest = this.heightAt(cx + 0.45 * r * nx, cz + 0.45 * r * nz)
        if (crest !== undefined)
          (this.spray ??= new WaterSpray()).emit(cx, crest, cz, nx, nz, vx, vz, r, speed, amount)
      }
    }
  }

  // Both kinds of pressure redistribute water over a circular footprint.
  // First subtract the weighted mean of the profile over just the wet
  // cells, so even a partial footprint at a wall conserves volume.
  private redistribute(x: number, z: number, r: number, strength: number, foam: number, nx = 0, nz = 0) {
    const directional = nx !== 0 || nz !== 0
    const { columns, rows, dx, dz, cells } = this
    const u = (x - this.left) / dx,
      v = (z - this.back) / dz
    if (u < 0 || v < 0 || u > columns - 1 || v > rows - 1) return false
    const x0 = Math.max(0, Math.ceil(u - r / dx)),
      x1 = Math.min(columns - 1, Math.floor(u + r / dx))
    const z0 = Math.max(0, Math.ceil(v - r / dz)),
      z1 = Math.min(rows - 1, Math.floor(v + r / dz))
    let weight = 0,
      total = 0
    for (let pass = 0; pass < 2; pass++) {
      for (let j = z0; j <= z1; j++)
        for (let i = x0; i <= x1; i++) {
          const p = 4 * (j * columns + i)
          const sx = (i - u) * dx,
            sz = (j - v) * dz
          const q = (sx * sx + sz * sz) / (r * r)
          if (q >= 1 || cells[p + W] < 0.5) continue
          const w = (1 - q) ** 2
          // Point impacts lift the rim. A hull lifts the leading face
          // and takes the same volume from the water behind it.
          const profile = directional ? (sx * nx + sz * nz) / r : q
          if (!pass) {
            weight += w
            total += w * profile
          } else {
            const delta = strength * w * (profile - total / weight)
            if (directional) {
              cells[p + H] += 0.147 * delta
              cells[p + V] += 1.42 * delta
              if (delta > 0) cells[p + F] = clamp(cells[p + F] + foam * delta)
            } else {
              cells[p + V] += delta
              cells[p + F] = clamp(cells[p + F] + foam * (1 - q))
            }
          }
        }
      if (!weight) return false
    }
    this.active = true
    this.revision++
    return true
  }

  /** @internal Fixed steps are also used for precipitation and falling water. */
  advance(dt: number, rain = 0, exposed?: (x: number, y: number, z: number) => boolean) {
    if (!Number.isFinite(dt) || dt <= 0) return
    this.remainder += Math.min(dt, 0.125)
    while (this.remainder + 1e-10 >= this.step) {
      this.remainder -= this.step
      this.clock += this.step
      for (let i = 0; i < this.oscillators.length; i++) {
        const { phase, omega } = this.oscillators[i]
        this.waves[4 * i + 3] = (phase - this.clock * omega) % TAU
      }
      this.drops += this.step * Math.min(360, this.width * this.length * 3) * clamp(rain)
      while (this.drops >= 1) {
        this.drops--
        const x = this.left + this.rng() * this.width,
          z = this.back + this.rng() * this.length
        if (!exposed || exposed(x, this.level, z)) this.disturb(x, z, 0.38, 0.105)
      }
      for (const fall of this.falls) fall.advance(this.step, this)
      this.spray?.advance(this.step, this)
      if (this.active) this.integrate()
      if (this.lastWash && this.clock + 1e-8 >= this.nextWash) {
        this.trackWash(this.lastWash)
        this.nextWash = this.clock + 1 / 30
      }
      if (this.active && this.falls.length && (this.foamElapsed += this.step) >= 1 / 30) {
        this.drift(this.foamElapsed)
        this.foamElapsed = 0
      }
    }
    while (this.ringCount && this.clock - this.rings[2] > 2.3) {
      this.rings.copyWithin(0, 4)
      this.launchHeights.copyWithin(0, 1)
      this.ringCount--
    }
  }

  // Record contact in world space, including local wakes and splashes.
  // The shader can age these stamps without changing the simulation or
  // treating the stranded foam as navigable water.
  private trackWash(stamps: Float32Array) {
    const { cells, columns, rows, swell, clock } = this
    const scale = 2 * Math.max(0.05, swell)
    let changed = false
    for (let j = 0, i = 0; j < rows; j++) {
      const z = this.back + j * this.dz
      for (let k = 0; k < columns; k++, i++) {
        const coverage = cells[4 * i + W]
        if (!coverage || coverage === 4) continue
        const depth = (coverage - 1) * scale
        const column = depth + cells[4 * i + H]
        // Only the moving shoreline needs the full phase evaluation.
        if (column < -1.4 * swell || column > swell + 0.18) continue
        const water = column + this.swellAt(this.left + k * this.dx, z, depth)
        if (water > 0.008 && water < 0.18) {
          stamps[i] = clock
          changed = true
        }
      }
    }
    if (changed) this.washRevision++
  }

  // Backtrace the foam in the expanding surface current. Keep wave height
  // and vertical velocity untouched. Dry cells interrupt the transport.
  private drift(dt: number) {
    const { cells, columns, rows, dx, dz } = this
    const out = (this.foamBuffer ??= new Float32Array(rows * columns))
    for (const { plume } of this.falls) {
      if (plume.energy < 0.01) continue
      const speed = Math.min(2.6, Math.sqrt(plume.energy) * 0.81)
      const reach = 2 + 2.6 * speed
      const x0 = Math.max(0, Math.floor((plume.x - this.left - reach) / dx))
      const x1 = Math.min(columns - 1, Math.ceil((plume.x - this.left + reach) / dx))
      const z0 = Math.max(0, Math.floor((plume.z - this.back - reach) / dz))
      const z1 = Math.min(rows - 1, Math.ceil((plume.z - this.back + reach) / dz))
      const norm = 1 / (1 + Math.hypot(plume.vx, plume.vz))
      for (let j = z0; j <= z1; j++) {
        const z = this.back + j * dz - plume.z
        const sway = 0.24 * Math.sin(z * 3.1 + this.clock * 1.6)
        for (let i = x0; i <= x1; i++) {
          const id = i + j * columns
          const x = this.left + i * dx - plume.x
          const r = Math.sqrt(x * x + z * z + 0.21)
          const distance = dt * speed * Math.max(0, 1 - r / reach)
          const u = clamp(i - (distance * ((0.64 * x) / r + plume.vx * norm + sway)) / dx, 0, columns - 1)
          const v = clamp(
            j - (distance * ((0.64 * z) / r + plume.vz * norm + 0.2 * Math.sin(x * 3 - this.clock * 1.34))) / dz,
            0,
            rows - 1,
          )
          const a = Math.min(columns - 2, Math.floor(u)),
            b = Math.min(rows - 2, Math.floor(v))
          const p = 4 * (a + b * columns) + F,
            q = p + 4 * columns
          const s = u - a,
            t = v - b
          out[id] =
            cells[4 * id + W] < 0.5
              ? 0
              : ((1 - s) * cells[p] + s * cells[p + 4]) * (1 - t) + ((1 - s) * cells[q] + s * cells[q + 4]) * t
        }
      }
      for (let j = z0; j <= z1; j++)
        for (let i = x0; i <= x1; i++) {
          const id = i + j * columns
          cells[4 * id + F] = out[id]
        }
    }
  }

  private integrate() {
    const { cells: c, columns, rows, step, speed } = this
    const stride = 4 * columns
    const ax = step * (speed / this.dx) ** 2,
      az = step * (speed / this.dz) ** 2
    const decay = Math.exp(-this.damping * step),
      fade = Math.exp(-0.54 * step)
    const limit = Math.min(0.65, this.depth * 0.75)
    this.revision++
    // Reflect at solid neighbours (zero normal derivative). Update all
    // velocities before changing any heights so propagation is symmetric.
    for (let j = 0, p = 0; j < rows; j++)
      for (let i = 0; i < columns; i++, p += 4) {
        if (c[p + W] < 0.5) continue
        const h = c[p]
        const x =
          (i && c[p - 4 + W] >= 0.5 ? c[p - 4] - h : 0) +
          (i + 1 < columns && c[p + 4 + W] >= 0.5 ? c[p + 4] - h : 0)
        const z =
          (j && c[p - stride + W] >= 0.5 ? c[p - stride] - h : 0) +
          (j + 1 < rows && c[p + stride + W] >= 0.5 ? c[p + stride] - h : 0)
        c[p + V] = (c[p + V] + ax * x + az * z) * decay
      }
    let moving = false
    for (let j = 0, p = 0; j < rows; j++)
      for (let i = 0; i < columns; i++, p += 4) {
        const h = c[p] + c[p + V] * step
        if (Math.abs(h) > limit) c[p + V] = 0
        c[p] = clamp(h, -limit, limit)
        c[p + F] *= fade
        if (this.ocean) {
          const edge = Math.min(i, j, columns - 1 - i, rows - 1 - j)
          if (edge < 6) {
            const absorb = 1 - (1 - edge / 6) ** 2
            c[p] *= absorb
            c[p + V] *= absorb
            c[p + F] *= absorb
          }
        }
        if (!moving && (Math.abs(c[p + V]) > 0.0001 || Math.abs(c[p]) > 0.00001 || c[p + F] > 0.001)) moving = true
      }
    // Swell and the waterfall animation have their own clock. Local waves
    // can sleep without freezing those or preventing the next rain impact.
    if (!moving) this.resetGrid()
  }

  private resetGrid() {
    const c = this.cells
    for (let i = 0; i < c.length; i += 4) c[i] = c[i + V] = c[i + F] = 0
    this.active = false
    this.revision++
  }

  clear() {
    this.resetGrid()
    if (this.lastWash) {
      this.lastWash.fill(unwashed)
      this.washRevision++
      this.nextWash = this.clock
    }
    for (const fall of this.falls) fall.clear()
    this.spray?.clear()
    this.remainder = this.drops = this.foamElapsed = this.ringCount = 0
    this.rng = random(5519)
  }

  /** Run a new surface forward before its first draw, in simulation seconds. */
  prime(seconds: number) {
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 30) throw RangeError('Invalid water warm-up time')
    while (seconds > 1e-8) {
      this.advance(Math.min(seconds, 0.125))
      seconds -= 0.125
    }
  }
}
