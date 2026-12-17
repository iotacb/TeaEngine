import { clamp, random, TAU } from './math'
import type { V2, V3 } from './types'

import { WaterfallSimulation, type Waterfall } from './waterfall'
import { WaterSpray } from './water-spray'
import { WaterBubbles } from './water-bubbles'
import { WaterVolume, type LiftOptions } from './water-volume'
import type { WetFloor } from './wetness'
import { WaterRim } from './water-rim'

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
  /** Metres to the bed. Bounds underwater lighting and sets the wave and contact scale. */
  depth?: number
  /** Linear deep water tint and transmission distance in metres. */
  color?: V3
  clarity?: number
  /** Strength of the screen-space refraction. Zero leaves the view unbent. */
  refraction?: number
  /** Short wind ripples below the simulation grid. Optical slope gain, 0 to 4. */
  capillary?: number
  /** Concentration of existing light by waves, from 0 (off) to 4. Defaults to 1. */
  caustics?: number
  /** Mix in caustics projected from the live wave surface. WebGPU, 0 to 1. */
  projectedCaustics?: number
  /** Reach in metres of reflected caustics on walls and ceilings above a basin. */
  causticReach?: number
  /** Multiplier for bubbles entrained by impacts and falls. */
  bubbles?: number
  /** Receive spray and wave wash on the floor surrounding a finite basin. */
  spillTo?: WetFloor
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
  readonly restLevel: number
  private drawdown = 0
  private transferring = false
  /** @internal Include the returning crest until the basin settles. */
  get displacementLimit() {
    return this.transferring ? this.depth * 0.85 : Math.min(0.65, this.depth * 0.75)
  }
  /** Mean level for volume accounting. Use heightAt for the local waterline. */
  get level() {
    return this.restLevel - this.drawdown
  }
  private readonly area: number
  private readonly cellArea: number
  private readonly lifted: WaterVolume[] = []
  get volumes(): readonly WaterVolume[] {
    return this.lifted
  }
  readonly width: number
  readonly length: number
  readonly depth: number
  readonly ocean: boolean
  /** @internal Irregular banks require per-pixel coverage from the water mesh. */
  readonly masked: boolean
  readonly seabed?: WaterOptions['seabed']
  readonly color: V3
  readonly clarity: number
  readonly refraction: number
  readonly capillary: number
  readonly caustics: number
  readonly projectedCaustics: number
  readonly causticReach: number
  readonly bubbles: number
  /** @internal Allocated on the first injection or active waterfall. */
  air?: WaterBubbles
  get bubbleCount() {
    return this.air?.count ?? 0
  }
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
  /** @internal Allocated on the first breaking wave or contact. */
  spray?: WaterSpray
  /** @internal Rim geometry and landings share the same floor elevations. */
  readonly rim?: WaterRim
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
    this.restLevel = center[1]
    this.width = positive(size[0], 'width')
    this.length = positive(size[1], 'length')
    this.left = center[0] - this.width / 2
    this.back = center[2] - this.length / 2
    this.ocean = options.ocean ?? false
    this.masked = !!contains
    this.seabed = options.seabed
    if (this.seabed && !this.ocean) throw Error('Use seabed on an ocean and contains on a basin')
    if (this.ocean && contains) throw Error('A moving ocean grid cannot have a fixed mask')
    if (this.ocean && options.spillTo) throw Error('Spill to a floor from a finite basin')
    this.depth = positive(options.depth ?? 1, 'depth')
    this.color = [...(options.color ?? [0.012, 0.17, 0.21])]
    this.clarity = positive(options.clarity ?? 2.4, 'clarity')
    this.refraction = options.refraction ?? 1
    this.capillary = options.capillary ?? 0
    this.caustics = options.caustics ?? 1
    this.projectedCaustics = options.projectedCaustics ?? 0
    this.causticReach = options.causticReach ?? 0
    this.bubbles = options.bubbles ?? 1
    if (
      ![this.refraction, this.capillary, this.caustics, this.bubbles].every(x => x >= 0 && x <= 4) ||
      !(this.projectedCaustics >= 0 && this.projectedCaustics <= 1) ||
      !Number.isFinite(this.causticReach) ||
      this.causticReach < 0 ||
      (this.causticReach && this.ocean)
    )
      throw RangeError('Invalid water optics or bubble density')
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
    let area = 0,
      wet = 0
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
        if (coverage >= 0.5) {
          wet++
          area += (i && i < this.columns - 1 ? 1 : 0.5) * (j && j < this.rows - 1 ? 1 : 0.5)
        }
      }
    this.area = area * this.dx * this.dz
    // The symmetric stencil exchanges equal amounts between neighbours.
    // Assign each participating sample an equal share of the wet area.
    this.cellArea = this.area / Math.max(1, wet)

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
    if (options.spillTo) this.rim = new WaterRim(this, options.spillTo)
  }

  // The beach mask also carries signed depth in swell units. The solver
  // stops above the highest run-up. The mesh meets the actual bed.
  private coverage(x: number, z: number) {
    if (!this.seabed) return 1
    return clamp(1 + (0.5 * (this.level - this.seabed(x, z))) / Math.max(0.05, this.swell), 0, 4)
  }

  private sample(x: number, z: number, channel: number) {
    // Transforming a perimeter vertex back into grid coordinates can
    // put it a few ulps past the last column, losing an entire lip.
    const gx = (x - this.left) / this.dx,
      gz = (z - this.back) / this.dz
    if (gx < -1e-9 || gz < -1e-9 || gx > this.columns - 1 + 1e-9 || gz > this.rows - 1 + 1e-9) return 0
    const u = clamp(gx, 0, this.columns - 1),
      v = clamp(gz, 0, this.rows - 1)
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
    const height = this.restLevel + this.sample(x, z, H)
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

  /** Test both the connected water column and any lifted water. */
  submerged(point: V3) {
    const [x, y, z] = point
    if (!Number.isFinite(y)) return false
    if (this.volumeAt(point)) return true
    const h = this.heightAt(x, z)
    return h !== undefined && y < h && y >= (this.seabed?.(x, z) ?? this.restLevel - this.depth)
  }

  /** The suspended body containing a world point, if any. */
  volumeAt(point: V3) {
    if (!this.lifted.length || point[1] < this.restLevel - this.depth) return
    const surface = this.heightAt(point[0], point[2])
    for (const volume of this.lifted) {
      if (volume.contains(point) || (surface !== undefined && volume.joins(point, surface))) return volume
    }
  }

  /** Inject a burst below the current surface. Returns the number accepted. */
  aerate([x, y, z]: V3, count = 24, spread = 0.13) {
    if (!Number.isInteger(count) || count < 0 || !Number.isFinite(spread) || spread < 0)
      throw RangeError('Invalid bubble count or spread')
    const h = this.heightAt(x, z)
    if (
      !count ||
      h === undefined ||
      !Number.isFinite(y) ||
      y >= h ||
      y < (this.seabed?.(x, z) ?? this.restLevel - this.depth)
    )
      return 0
    return (this.air ??= new WaterBubbles()).emit(this, x, y, z, count, spread)
  }

  /** Lift part of a finite basin. Reserve enough water for every body
   * to clear the surface while retaining at least half the basin depth. */
  lift(x: number, z: number, options: LiftOptions) {
    if (this.ocean) throw Error('Lift requires a finite basin')
    const y = this.heightAt(x, z)
    if (y === undefined || this.lifted.length >= 128) return
    const drop = new WaterVolume([x, y, z], options)
    let volume = drop.volume
    for (const other of this.lifted) volume += other.volume
    if (volume > this.area * this.depth * 0.5) return
    this.lifted.push(drop)
    this.balance()
    return drop
  }

  private balance(moving = false) {
    // The displaced cap changes as the waterline falls. Usually one
    // iteration suffices. Bracket the root for a nearly full-width cap.
    let lo = 0,
      hi = this.depth * 0.5
    for (let i = 0; i < 32; i++) {
      let raised = 0
      for (const drop of this.lifted) raised += drop.above(this.level)
      const next = raised / this.area
      if (Math.abs(this.drawdown - next) < 1e-8) {
        this.drawdown = next
        break
      }
      if (next > this.drawdown) lo = this.drawdown
      else hi = this.drawdown
      this.drawdown = i < 4 ? next : (lo + hi) * 0.5
    }
    for (const drop of this.lifted) this.transfer(drop, drop.above(this.level), moving)
  }

  // Exchange only the change in the emerged cap, at the lift or landing
  // site. The wave solver carries it to the walls at the local wave speed.
  // Follow the cross-section during a lift. On re-entry the water spreads
  // away from the core, feeding a crest around the impact site.
  private transfer(drop: WaterVolume, raised: number, moving = false) {
    const change = drop.emerged - raised
    if (!change) return
    drop.emerged = raised
    const { columns, rows, dx, dz, cells } = this
    // The centroid and aspect of a horizontal slice change with its
    // taper and shears. Follow those sections as they pass the waterline.
    const [rx, ry, rz] = drop.radii
    const [bx, bz, shear, taper] = drop.bend
    const h = clamp((drop.waterline - drop.position[1]) / ry, -1, 1)
    const k = h * h - 0.2
    const x = drop.position[0] + rx * (bx * k + shear * ((1 - h * h) * 0.25 - 0.2))
    const z = drop.position[2] + rz * bz * k
    const u = clamp((x - this.left) / dx, 0, columns - 1)
    const v = clamp((z - this.back) / dz, 0, rows - 1)
    const aspect = Math.sqrt(rx / rz) * (1 + taper * h)
    const inward = change > 0
    let r = Math.max((inward ? 2.13 : 2.64) * drop.radius, 2.4 * Math.max(dx / aspect, dz * aspect))
    // Enlarge a partial footprint at a wall or in shallow water. Avoid
    // extracting more water than the wet samples can supply.
    const sign = Math.sign(change)
    const required = Math.max(Math.abs(change), drop.volume * 0.76) / this.cellArea
    const maxRadius = 2 * (this.width + this.length) * Math.max(aspect, 1 / aspect)
    let weight = 0
    for (;;) {
      const full = r >= maxRadius
      const rx = (r * aspect) / dx,
        rz = r / (aspect * dz)
      const x0 = Math.max(0, Math.ceil(u - rx)),
        x1 = Math.min(columns - 1, Math.floor(u + rx))
      const z0 = Math.max(0, Math.ceil(v - rz)),
        z1 = Math.min(rows - 1, Math.floor(v + rz))
      let total = 0
      for (let j = z0; j <= z1; j++) {
        const zz = ((j - v) / rz) ** 2
        for (let i = x0; i <= x1; i++) {
          const p = 4 * (j * columns + i)
          const q = ((i - u) / rx) ** 2 + zz
          if (q >= 1 || cells[p + W] < 0.5) continue
          const profile = full ? 1 : inward ? (1 - q) ** 2 * (0.18 + 5.2 * q) : (1 - q * q) ** 2
          // A second nearby lift must use water which is still available.
          const w = profile * Math.max(0, 0.76 * this.depth - sign * cells[p + H])
          if (weight) cells[p + H] += (w * change) / (weight * this.cellArea)
          else total += w
        }
      }
      if (weight) break
      if (total > 0 && (total >= required || full)) weight = total
      else if (full) return
      else r *= 1.5
    }
    this.transferring = true
    this.active = true
    this.revision++
    if (moving && change * drop.velocity[1] < 0 && drop.radius > 0.18)
      this.entrain(drop, change / drop.volume, x, z)
  }

  // Integrate momentum over the cap crossing the surface this step.
  // The downflow hollows a cavity under the body. The displaced rim
  // propagates out and the cavity closes into a second, upward surge.
  private entrain(drop: WaterVolume, fraction: number, x: number, z: number) {
    const speed = Math.min(9, Math.abs(drop.velocity[1]))
    if (speed < 0.32) return
    const entering = fraction > 0
    const pressure = fraction * (speed - 0.32) * (entering ? 1.28 * (0.56 + drop.emerged / drop.volume) : 0.48)
    const radius = drop.radius * (entering ? 1.52 : 1.45)
    this.impulse(x, z, pressure, radius, Math.abs(pressure) * 0.063, false)
    if (speed > 0.55) (this.spray ??= new WaterSpray()).exchange(this, drop, fraction)
  }

  private moveVolumes(dt: number) {
    for (let i = this.lifted.length - 1; i >= 0; i--) {
      const drop = this.lifted[i]
      drop.advance(dt)
      const [x, , z] = drop.position
      const h = this.heightAt(x, z)
      const ground = h === undefined ? this.rim?.floor.elevationAt(x, z) : undefined
      // Sample across the contact patch. A narrow central jet must not
      // jerk the entire neck upward when the drop hits.
      const r = drop.radius * 0.72
      drop.waterline =
        h === undefined
          ? (ground ?? this.level)
          : (2 * h +
              (this.heightAt(x - r, z) ?? h) +
              (this.heightAt(x + r, z) ?? h) +
              (this.heightAt(x, z - r) ?? h) +
              (this.heightAt(x, z + r) ?? h)) /
            6
      const state = drop.contact(drop.waterline)
      if (state === 'merged') {
        this.transfer(drop, 0)
        this.lifted.splice(i, 1)
      }
      if (state !== 'impact' || (h === undefined && ground === undefined)) continue
      // Only the first touch makes a small, sharp capillary ring. The
      // bulk impulse is distributed over the entire entry in transfer().
      const kick = Math.min(2.3, drop.radius * (1.4 - drop.velocity[1]))
      if (h !== undefined) this.disturb(x, z, kick, clamp(drop.radius * 0.66, 0.12, 0.59), kick * 0.17)
      if (drop.radius > 0.18 && drop.velocity[1] < -1) (this.spray ??= new WaterSpray()).exchange(this, drop, 0)
    }
    this.balance(true)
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
      if (this.bubbles && this.depth > 0.065)
        this.aerate(
          [x, height - Math.min(0.75 * this.depth, r * 0.92, 0.83), z],
          Math.ceil(Math.abs(kick) * 13 * this.bubbles),
          Math.min(0.45, r * 0.7),
        )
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
      if (this.lifted.length) this.moveVolumes(this.step)
      if (this.bubbles && this.falls.length) this.air ??= new WaterBubbles()
      this.air?.advance(this.step, this)
      this.spray?.advance(this.step, this)
      if (this.active) this.integrate()
      if (this.rim) this.rim.advance(this, this.step)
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
    const limit = this.displacementLimit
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
        // The cavity closes after the original body is gone. Shed the
        // fast, upward part of this crest as a second, narrower splash.
        if (this.transferring && c[p + V] > 1 && h + this.drawdown > 0.06 && this.spray) {
          const rise = c[p + V]
          const px = this.left + i * this.dx,
            pz = this.back + j * this.dz
          const y = this.restLevel + h + rise * step + this.swellAt(px, pz, this.depth)
          this.spray.crest(this.time, px, y, pz, rise, step * this.cellArea)
          c[p + F] = Math.min(1, c[p + F] + 1.61 * step * (rise - 1))
        }
      }
    let moving = false,
      limited = false
    for (let j = 0, p = 0; j < rows; j++)
      for (let i = 0; i < columns; i++, p += 4) {
        const h = c[p] + c[p + V] * step
        if (Math.abs(h) > limit) {
          if (this.transferring) {
            c[p + V] = (clamp(h, -limit, limit) - c[p]) / step
            limited = true
          } else c[p + V] = 0
        }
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
        if (
          !moving &&
          c[p + W] >= 0.5 &&
          (Math.abs(c[p + V]) > 0.0001 || Math.abs(c[p] + this.drawdown) > 0.00001 || c[p + F] > 0.001)
        )
          moving = true
      }
    if (limited) this.balanceVelocity()
    // Swell and the waterfall animation have their own clock. Local waves
    // can sleep without freezing those or preventing the next rain impact.
    if (!moving) this.resetGrid()
  }

  // Several coincident impacts can hit the safety limit on one side of
  // a wave. Limit the opposite flow in the same proportion. This keeps
  // its net volume zero without moving any resting cells at a distance.
  private balanceVelocity() {
    const { cells, step } = this
    let up = 0,
      down = 0
    for (let i = V; i < cells.length; i += 4) {
      const v = cells[i]
      if (v > 0) up += v
      else down -= v
    }
    const scale = Math.min(up, down) / Math.max(1e-12, up, down)
    for (let i = V; i < cells.length; i += 4) {
      const v = cells[i]
      if (v > 0 === up > down) {
        cells[i] = v * scale
        cells[i - V] += step * (cells[i] - v)
      }
    }
  }

  private resetGrid() {
    const c = this.cells
    for (let i = 0; i < c.length; i += 4) {
      c[i] = this.drawdown && c[i + W] >= 0.5 ? -this.drawdown : 0
      c[i + V] = c[i + F] = 0
    }
    this.active = false
    if (!this.lifted.length) this.transferring = false
    this.revision++
  }

  clear() {
    this.lifted.length = this.drawdown = 0
    this.resetGrid()
    if (this.lastWash) {
      this.lastWash.fill(unwashed)
      this.washRevision++
      this.nextWash = this.clock
    }
    for (const fall of this.falls) fall.clear()
    this.spray?.clear()
    this.rim?.clear()
    this.air?.clear()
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
