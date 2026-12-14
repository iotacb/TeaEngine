import { clamp, random } from './math'
import type { AABB, V2, V3 } from './types'
import type { WaterSurface } from './water-surface'

export interface Waterfall {
  /** Outlet at the bottom of the incoming stream, in metres. */
  lip: V3
  width: number
  /** Horizontal velocity in m/s. */
  velocity: V2
  /** Supply in cubic metres per second, and nominal parcel spacing in metres. */
  flow?: number
  spacing?: number
  /** Optional rock/bed elevation and explicit simulation domain for long courses. */
  bed?: (x: number, z: number) => number
  bounds?: AABB
}

// Each parcel carries spacing³ cubic metres. The spray is a rendering
// tracer for collisions, not another source of water.
const gravity = 9.81
const capacity = 8192
export const sprayCount = 2304

export class WaterfallSimulation {
  readonly lip: V3
  readonly width: number
  readonly velocity: V2
  readonly bounds: AABB
  readonly spacing: number
  readonly bed?: Waterfall['bed']
  readonly parcelVolume: number
  private rate = 0
  get flow() {
    return this.rate
  }
  set flow(q: number) {
    if (!Number.isFinite(q) || q < 0 || q > this.parcelVolume * capacity * 4)
      throw RangeError('Invalid waterfall flow')
    this.rate = q
  }
  private size = 0
  get count() {
    return this.size
  }
  get volume() {
    return this.size * this.parcelVolume
  }
  private received = 0
  private released = 0
  private lost = 0
  get delivered() {
    return this.received * this.parcelVolume
  }
  get emitted() {
    return this.released * this.parcelVolume
  }
  get escaped() {
    return this.lost * this.parcelVolume
  }
  private contacts = 0
  /** @internal Recent landing positions and horizontal momentum weighted by impact energy. */
  readonly plume = { x: 0, z: 0, vx: 0, vz: 0, energy: 0 }
  get collisions() {
    return this.contacts
  }
  private credit = 0
  private sequence = 0
  private rng = random(8425)
  private speed: number
  /** @internal Simulation seconds since the last reset. */
  time = 0
  /** @internal Packed XYZ, velocity XYZ, aeration and age. */
  readonly particles = new Float32Array(capacity * 8)
  /** @internal Recent parcel positions for reconstructing the stream after warm-up or missed draws. */
  readonly history = Array.from({ length: 12 }, () => ({ time: 0, count: 0, particles: new Float32Array(0) }))
  private sample = 0
  /** @internal Stable phase for fine streams when a parcel changes slots. */
  readonly phases = new Float32Array(capacity)
  /** @internal XYZ and life followed by velocity XYZ and size. */
  readonly spray = new Float32Array(sprayCount * 8)
  private sprayIndex = 0
  private readonly head = new Int32Array(32768)
  private readonly next = new Int32Array(capacity)
  /** @internal */
  generation = 0

  constructor(options: Waterfall, level: number) {
    const { lip, width, velocity, spacing = 0.12, bed } = options
    this.speed = Math.hypot(...velocity)
    if (
      !lip.every(Number.isFinite) ||
      !(lip[1] > level) ||
      !Number.isFinite(width) ||
      width <= 0 ||
      !(this.speed > 0 && Number.isFinite(this.speed)) ||
      !(spacing >= 0.025 && spacing <= 1)
    )
      throw RangeError('Invalid waterfall outlet or particle spacing')
    this.lip = [...lip]
    this.width = width
    this.velocity = [...velocity]
    this.spacing = spacing
    this.parcelVolume = spacing ** 3
    this.bed = bed
    this.flow = options.flow ?? width * this.speed * 0.28
    const flight = Math.sqrt((2 * (lip[1] - level)) / gravity)
    const x = lip[0] + flight * velocity[0],
      z = lip[2] + flight * velocity[1]
    const pad = width * 0.65 + 0.9 + spacing * 3
    this.bounds = options.bounds
      ? [...options.bounds]
      : [
          Math.min(lip[0], x) - pad,
          level - spacing * 4,
          Math.min(lip[2], z) - pad,
          Math.max(lip[0], x) + pad,
          lip[1] + 1.6 + spacing * 3,
          Math.max(lip[2], z) + pad,
        ]
    const b = this.bounds
    if (
      !b.every(Number.isFinite) ||
      lip.some((v, i) => v <= b[i] || v >= b[i + 3]) ||
      b[1] >= level ||
      [0, 1, 2].reduce((n, i) => n * (Math.ceil((b[i + 3] - b[i]) / spacing) + 6), 1) > 4000000
    )
      throw RangeError('Waterfall bounds must contain the outlet and waterline. Increase spacing for large falls.')
  }

  clear() {
    this.size =
      this.received =
      this.released =
      this.lost =
      this.credit =
      this.sequence =
      this.contacts =
      this.time =
      this.sprayIndex =
        0
    this.spray.fill(0)
    for (const frame of this.history) frame.time = 0
    this.sample = 0
    this.plume.energy = 0
    this.rng = random(8425)
    this.generation++
  }

  private remember() {
    // Keep at most 0.4 seconds. Reuse the storage, growing it only as
    // the stream fills. Emptying the outlet must leave no ghost water.
    const sample = Math.floor(this.time * 30 + 1e-8)
    if (sample === this.sample) return
    this.sample = sample
    const frame = this.history.shift()!
    const n = this.size * 8
    if (frame.particles.length < n)
      frame.particles = new Float32Array(Math.min(capacity * 8, Math.ceil(n / 2048) * 2048))
    frame.particles.set(this.particles.subarray(0, n))
    frame.count = this.size
    frame.time = this.time
    this.history.push(frame)
  }

  private emit(dt: number) {
    const p = this.particles,
      [x, y, z] = this.lip,
      [vx, vz] = this.velocity
    const spacing = this.spacing
    const height = this.rate / (this.width * this.speed)
    this.credit += (dt * this.rate) / this.parcelVolume
    const n = Math.min(Math.floor(this.credit), capacity - this.size)
    this.credit -= Math.floor(this.credit)
    for (let i = 0; i < n; i++) {
      // Distribute parcels across the entire outlet cross section without
      // clumping newly released neighbours into a high-pressure point.
      const t = ((i + 0.5) * dt) / n
      const id = ++this.sequence
      const offset = ((((id * 0.754877666) % 1) - 0.5) * this.width) / this.speed
      const px = x + vz * offset - vx * t,
        pz = z - vx * offset - vz * t
      const py = y + spacing * 0.42 + ((id * 0.569840296) % 1) * height
      if (this.bed && py < this.bed(px, pz) + spacing * 0.4) continue
      const k = this.size++ * 8
      this.phases[k / 8] = (id * 0.618033989) % 1
      p[k] = px
      p[k + 1] = py
      p[k + 2] = pz
      const ripple = 0.12 * Math.sin(this.time * 9 + offset * 12)
      p[k + 3] = vx + this.rng(-0.11, 0.11)
      p[k + 4] = ripple + this.rng(-0.12, 0.12)
      p[k + 5] = vz + this.rng(-0.11, 0.11)
      p[k + 6] = 0.05
      p[k + 7] = 0
      this.released++
    }
  }

  // Short-range pressure and viscosity. Each pair gets equal and opposite
  // impulses once. Bucket collisions are rejected by the distance test.
  private interact(dt: number) {
    const p = this.particles,
      h = this.spacing,
      radius = h * 1.35
    const hash = (x: number, y: number, z: number) => ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) & 32767
    this.head.fill(-1)
    for (let i = 0; i < this.size; i++) {
      const k = i * 8,
        x = p[k],
        y = p[k + 1],
        z = p[k + 2]
      const a = Math.floor(x / radius),
        b = Math.floor(y / radius),
        c = Math.floor(z / radius)
      for (let u = a - 1; u <= a + 1; u++)
        for (let v = b - 1; v <= b + 1; v++)
          for (let w = c - 1; w <= c + 1; w++) {
            for (let j = this.head[hash(u, v, w)]; j !== -1; j = this.next[j]) {
              const q = j * 8
              const dx = x - p[q],
                dy = y - p[q + 1],
                dz = z - p[q + 2]
              const d2 = dx * dx + dy * dy + dz * dz
              if (d2 >= radius * radius || d2 < 1e-10) continue
              const d = Math.sqrt(d2)
              const weight = 1 - d / radius
              const pressure = ((Math.max(0, h - d) * 0.15) / dt - 0.07 * weight) / d
              const visc = weight * 0.115
              const ix = dx * pressure + (p[q + 3] - p[k + 3]) * visc
              const iy = dy * pressure + (p[q + 4] - p[k + 4]) * visc
              const iz = dz * pressure + (p[q + 5] - p[k + 5]) * visc
              p[k + 3] += ix
              p[k + 4] += iy
              p[k + 5] += iz
              p[q + 3] -= ix
              p[q + 4] -= iy
              p[q + 5] -= iz
            }
          }
      const slot = hash(a, b, c)
      this.next[i] = this.head[slot]
      this.head[slot] = i
    }
  }

  private splash(x: number, y: number, z: number, speed: number) {
    const p = this.spray
    const k = (this.sprayIndex++ % sprayCount) * 8
    p[k] = x
    p[k + 1] = y
    p[k + 2] = z
    p[k + 3] = 1
    const v = Math.min(4.8, speed * 0.68)
    p[k + 4] = this.rng(-0.66, 0.66) * v
    p[k + 5] = this.rng(0.25, 1) * v
    p[k + 6] = this.rng(-0.66, 0.66) * v
    // Fine droplets lose momentum quickly and hang in the air as mist.
    const mist = speed > 2.8 && this.rng() < 0.24
    const scale = clamp(Math.sqrt(this.rate / 6), 0.33, 1)
    p[k + 7] = mist ? this.rng(0.34, 0.84) * scale : this.rng(0.004, 0.015)
    if (mist) {
      p[k + 4] *= 0.59
      p[k + 5] *= 0.73 * scale
      p[k + 6] *= 0.59
    }
  }

  /** @internal Called at the receiving surface's fixed time step. */
  advance(dt: number, receiver: WaterSurface) {
    this.time += dt
    const plume = this.plume
    plume.energy *= Math.exp(-dt * 3)
    this.emit(dt)
    this.interact(dt)
    const spray = this.spray
    for (let i = 0; i < spray.length; i += 8) {
      if (spray[i + 3] <= 0) continue
      const mist = spray[i + 7] > 0.1
      if (mist) {
        const drag = 1 - dt * 1.65
        spray[i + 4] *= drag
        spray[i + 5] *= drag
        spray[i + 6] *= drag
      } else spray[i + 5] -= gravity * dt
      spray[i] += spray[i + 4] * dt
      spray[i + 1] += spray[i + 5] * dt
      spray[i + 2] += spray[i + 6] * dt
      spray[i + 3] -= dt * (mist ? 0.57 : 1.55)
      if (spray[i + 1] < receiver.level || (this.bed && spray[i + 1] < this.bed(spray[i], spray[i + 2])))
        spray[i + 3] = 0
    }
    const p = this.particles,
      b = this.bounds,
      bed = this.bed,
      r = this.spacing * 0.42
    for (let i = 0; i < this.size;) {
      const k = i * 8
      let x = p[k],
        y = p[k + 1],
        z = p[k + 2],
        vx = p[k + 3],
        vy = p[k + 4] - gravity * dt,
        vz = p[k + 5]
      let foam = p[k + 6] * (1 - 0.9 * dt)
      // Entrained air increases as the falling stream stretches apart.
      foam += (1 - foam) * clamp((-vy - 1.25) * 0.28) * 4.5 * dt
      // Sweep in sub-radius increments so fast parcels cannot jump a lip.
      const steps = bed ? Math.min(20, 1 + Math.floor((dt * Math.sqrt(vx * vx + vy * vy + vz * vz)) / r)) : 1
      const sub = dt / steps
      for (let j = 0; j < steps; j++) {
        const px = x + vx * sub,
          py = y + vy * sub,
          pz = z + vz * sub
        const floor = bed ? bed(px, pz) + r : -Infinity
        if (!bed || py >= floor) {
          x = px
          y = py
          z = pz
          continue
        }
        const dx = bed(px - r, pz) - bed(px + r, pz),
          dz = bed(px, pz - r) - bed(px, pz + r)
        const inv = 1 / Math.sqrt(dx * dx + dz * dz + 4 * r * r)
        const nx = dx * inv,
          ny = 2 * r * inv,
          nz = dz * inv
        const vn = Math.min(0, nx * vx + ny * vy + nz * vz)
        if (vn < -1.6) {
          this.contacts++
          foam = Math.min(1, foam - 0.18 * vn)
          if (this.rng() < 0.58) this.splash(x, y, z, -vn)
        }
        const slide = 1 - 0.22 * sub
        vx = (vx - 1.14 * vn * nx) * slide
        vy = (vy - 1.14 * vn * ny) * slide
        vz = (vz - 1.14 * vn * nz) * slide
        // A steep face blocks lateral motion. Never teleport a parcel to
        // the top of a tall obstacle just because its projection overlaps.
        if (floor - y < r * 0.5) {
          x = px
          z = pz
          y = floor
        } else {
          y = Math.max(y + vy * sub, bed(x, z) + r)
        }
      }
      const hit = y <= receiver.level && receiver.contains(x, z)
      if (hit || y <= b[1] || x < b[0] || z < b[2] || x > b[3] || y > b[4] || z > b[5] || p[k + 7] > 20) {
        if (hit) {
          this.received++
          const impulse = this.parcelVolume * Math.max(1, -vy)
          plume.energy += impulse
          const mix = impulse / plume.energy
          plume.x += (x - plume.x) * mix
          plume.z += (z - plume.z) * mix
          plume.vx += (vx - plume.vx) * mix
          plume.vz += (vz - plume.vz) * mix
          const energy = clamp(impulse * 5, 0.004, 0.32)
          receiver.disturb(x, z, energy, Math.max(0.27, r * 5), energy * 1.45)
          if (vy < -1.3) this.splash(x, receiver.level, z, -vy)
        } else this.lost++
        this.size--
        if (i !== this.size) {
          p.copyWithin(k, this.size * 8, this.size * 8 + 8)
          this.phases[i] = this.phases[this.size]
        }
      } else {
        p[k] = x
        p[k + 1] = y
        p[k + 2] = z
        p[k + 3] = vx
        p[k + 4] = vy
        p[k + 5] = vz
        p[k + 6] = foam
        p[k + 7] += dt
        i++
      }
    }
    this.remember()
  }
}
