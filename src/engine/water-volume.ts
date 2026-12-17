import { clamp } from './math'
import type { V3 } from './types'

export interface LiftOptions {
  /** Radius of an equal-volume sphere, in metres. */
  radius: number
  /** Optional suspension point in world space. Without one the drop moves freely. */
  target?: V3
  /** Initial velocity in m/s. Defaults to a small upward kick. */
  velocity?: V3
  /** Downward acceleration, m/s². Zero by default. */
  gravity?: number
  /** Initial centre depth below the local waterline, metres. */
  submergence?: number
  /** Width of the slow contact in local radii, 0 to 1.5. Default 0.36. */
  cohesion?: number
}

/** A free body of water. Its two principal stretch modes are damped
 * oscillators. The third axis enforces constant volume. The taper and
 * shears preserve the area of each horizontal cross section. */
export class WaterVolume {
  readonly position: V3
  readonly velocity: V3
  readonly radius: number
  readonly volume: number
  readonly radii: V3
  readonly cohesion: number
  /** @internal Local reference plane for the two branches of the neck. */
  waterline = 0
  /** @internal Volume already withdrawn from the wave grid. */
  emerged = 0
  /** @internal Lateral bend, transverse shear, and taper. */
  readonly bend: [number, number, number, number] = [0, 0, 0, 0]
  private destination?: V3
  private acceleration = 0
  private stretch = 0
  private squeeze = 0
  private swing = 0
  private ripple = 0
  private age = 0
  private returning = false
  private landed = false
  private readonly frequency: number

  constructor(origin: V3, options: LiftOptions) {
    const { radius, velocity = [0, 1.4, 0], target, gravity = 0 } = options
    if (!origin.every(Number.isFinite) || !(radius >= 0.015 && radius <= 10))
      throw RangeError('Invalid water volume position or radius')
    this.radius = radius
    this.cohesion = options.cohesion ?? 0.36
    const submergence = options.submergence ?? 0
    if (!(this.cohesion >= 0 && this.cohesion <= 1.5) || !Number.isFinite(submergence) || submergence < 0)
      throw RangeError('Invalid water cohesion or submergence')
    this.volume = (4 * Math.PI * radius ** 3) / 3
    this.position = [...origin]
    this.waterline = origin[1]
    this.position[1] -= submergence
    this.velocity = [0, 0, 0]
    this.radii = [radius, radius, radius]
    this.frequency = clamp(3.1 / Math.sqrt(radius), 2, 14)
    this.gravity = gravity
    if (target) this.hold(target)
    this.impulse(velocity)
    this.stretch = -0.83
    this.squeeze = 0.14
    this.shape()
  }

  get gravity() {
    return this.acceleration
  }
  set gravity(value: number) {
    if (!Number.isFinite(value) || value < 0 || value > 100) throw RangeError('Invalid water gravity')
    this.acceleration = value
  }

  /** Pull the centre towards a movable anchor with a damped spring. */
  hold(point: V3) {
    if (!point.every(Number.isFinite)) throw RangeError('Invalid water target')
    this.destination = [...point]
    this.returning = false
  }

  /** @internal A fast interface has little time to draw up a meniscus.
   * Keep the same width for the visible profile and immersion tests. */
  get joint() {
    return this.cohesion / (1 + 0.36 * Math.max(0, Math.abs(this.velocity[1]) - 1.5))
  }

  /** Detach the anchor. Pass zero to coast in weightlessness. */
  release(gravity = 9.81) {
    this.gravity = gravity
    this.destination = undefined
    this.returning = true
  }

  /** Change linear velocity and excite the free surface. */
  impulse(delta: V3) {
    if (!delta.every(Number.isFinite)) throw RangeError('Invalid water impulse')
    for (let i = 0; i < 3; i++) this.velocity[i] = clamp(this.velocity[i] + delta[i], -50, 50)
    this.swing = clamp(this.swing + 0.32 * delta[1] - 0.16 * Math.hypot(delta[0], delta[2]), -3, 3)
    this.ripple = clamp(this.ripple + 0.33 * (delta[0] - delta[2]), -2, 2)
  }

  /** @internal Inverse of the section taper and two shears in drop.vert. */
  section(x: number, z: number, h: number) {
    const p = this.position,
      r = this.radii
    if (Math.abs(h) > 1) {
      const e = Math.abs(h) - 1
      h = Math.sign(h) * (1 + e / (1 + 4 * e))
    }
    const k = h * h - 0.2
    const b = this.bend,
      s = 1 + b[3] * h
    const v = ((z - p[2]) / r[2] - b[1] * k) * s
    const u = ((x - p[0]) / r[0] - b[0] * k - b[2] * (v * v - 0.2)) / s
    return u * u + v * v
  }

  contains([x, y, z]: V3) {
    const h = (y - this.position[1]) / this.radii[1]
    return Math.abs(h) <= 1 && this.section(x, z, h) + h * h <= 1
  }

  /** @internal A polynomial smooth union of the plane and the unit
   * sphere. On its boundary the two signed distances are k*u² and
   * k*(1-u)². Invert the small wave offset applied to the lower rings. */
  joins([x, y, z]: V3, surface: number) {
    const k = this.joint,
      ry = this.radii[1]
    const top = this.waterline + k * ry
    if (!k || y < surface || y >= top) return false
    const t = (top - y) / (k * ry)
    const q = (surface - this.waterline) / (k * ry)
    const a = clamp(1 - (2 * t) / (1 + Math.sqrt(Math.max(0, 1 - 4 * q * t))))
    const h = (this.waterline - this.position[1]) / ry + k * a
    const radius = 1 + k * (1 - Math.sqrt(a)) ** 2
    return this.section(x, z, h) + h * h <= radius * radius
  }

  /** @internal Exact volume above a horizontal cut through the deformed body. */
  above(level: number) {
    const h = clamp((this.position[1] - level) / this.radii[1], -1, 1)
    return this.volume * (0.5 + h * (0.75 - 0.25 * h * h))
  }

  private shape() {
    const r = this.radius
    this.radii[0] = r * Math.exp(this.squeeze - this.stretch * 0.5)
    this.radii[1] = r * Math.exp(this.stretch)
    this.radii[2] = r * Math.exp(-this.squeeze - this.stretch * 0.5)
    const phase = this.age * this.frequency
    const size = Math.min(1, r * 1.35)
    this.bend[0] = clamp(
      (0.12 + 0.27 * size) * Math.sin(0.71 * phase) + 0.24 * this.stretch - 0.12 * this.velocity[0],
      -0.55,
      0.55,
    )
    this.bend[1] = clamp((0.1 + 0.19 * size) * Math.sin(0.89 * phase) - 0.13 * this.velocity[2], -0.52, 0.52)
    this.bend[2] = size * (0.19 * Math.sin(1.13 * phase) + 0.1 * Math.cos(0.53 * phase))
    this.bend[3] = size * (0.23 * Math.sin(0.63 * phase) + 0.1 * Math.cos(0.81 * phase))
  }

  /** @internal */
  advance(dt: number) {
    this.age += dt
    const p = this.position,
      v = this.velocity,
      target = this.destination
    const immersion = this.landed && v[1] < 0 ? clamp(0.5 + (this.waterline - p[1]) / (2 * this.radii[1])) : 0
    const w = this.frequency,
      phase = this.age * w
    for (let i = 0; i < 3; i++) {
      const force = target ? 4.1 * (target[i] - p[i]) - 3.2 * v[i] : 0
      v[i] = clamp(v[i] + (force - (i === 1 ? this.gravity : 0)) * dt, -50, 50)
      // The returning water entrains more of the basin as the cap
      // sinks. Slow the entry progressively, even with large time steps.
      if (immersion && !target) v[i] /= 1 + 0.85 * immersion * Math.max(0, Math.abs(v[i]) - 1.6) * dt
      p[i] += v[i] * dt
    }
    const squash =
      0.117 * Math.sin(phase * 0.63) +
      0.02 * Math.abs(v[1]) -
      0.6 * immersion -
      (target ? 0.14 * Math.min(1, this.radius) : 0)
    this.swing += ((squash - this.stretch) * w * w - 0.81 * w * this.swing) * dt
    this.ripple += ((0.09 * Math.sin(phase * 0.87) - this.squeeze) * w * w * 1.67 - 0.55 * w * this.ripple) * dt
    this.stretch = clamp(this.stretch + this.swing * dt, -0.86, 0.49)
    this.squeeze = clamp(this.squeeze + this.ripple * dt, -0.36, 0.36)
    this.shape()
  }

  /** @internal Start the splash on first contact. The remaining cap
   * continues to displace water until it has completely rejoined. */
  contact(level: number) {
    // Grabbing a volume or moving its anchor is not a new collision.
    // Re-arm only once it has actually cleared the surface.
    const gap = this.position[1] - this.radii[1] - level
    if (gap > this.radius * 0.08) this.landed = false
    if ((!this.returning && this.age <= 0.15) || this.velocity[1] > 0) return
    if (!this.landed && gap <= 0 && (!this.destination || this.velocity[1] < -0.5)) {
      this.landed = true
      this.swing = Math.min(this.swing, -Math.min(3, -0.48 * this.velocity[1]))
      return 'impact'
    }
    if (!this.destination && this.position[1] + this.radii[1] * (1 + this.joint) <= level) return 'merged'
  }
}
