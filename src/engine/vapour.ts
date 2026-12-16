import { Data3DTexture, LinearFilter, RGFormat, Vector3 } from 'three'
import { clamp } from './math'
import type { V3, AABB } from './types'
export type Vent = { at: V3; radius: number; rate: number }
export interface VapourOptions {
  bounds: AABB
  cells?: V3
  /** Metres per second. Positive lift models buoyant warm vapour. */
  drift?: V3
  lift?: number
  /** Fractional loss rate per second. */
  dissipation?: number
  tint?: V3
  /** Extinction per metre at full saturation. */
  extinction?: number
}
const step = 1 / 20
/** Bounded semi-Lagrangian advection with buoyancy and a divergence-free
 * crosswind. R stores density, G a slower condensation reservoir. */
export class Vapour {
  readonly texture: Data3DTexture
  readonly low: Vector3
  readonly scale: Vector3
  readonly tint: Vector3
  readonly vents = new Set<Vent>()
  readonly drift: V3
  readonly cells: V3
  lift: number
  dissipation: number
  extinction: number
  private data: Float32Array
  private next: Float32Array
  private dew: Float32Array
  private readonly bytes: Uint8Array<ArrayBuffer>
  private clock = 0
  private residue = 0
  constructor({
    bounds,
    cells = [32, 24, 32],
    drift = [0.13, 0.02, 0],
    lift = 0.74,
    dissipation = 0.34,
    tint = [0.29, 0.34, 0.38],
    extinction = 1.3,
  }: VapourOptions) {
    const [a, b, c, x, y, z] = bounds
    const n = cells[0] * cells[1] * cells[2]
    if (
      ![...bounds, ...cells, ...drift, ...tint, lift, dissipation, extinction].every(Number.isFinite) ||
      x <= a ||
      y <= b ||
      z <= c ||
      !cells.every(i => Number.isInteger(i) && i >= 3 && i <= 128) ||
      n > 262144 ||
      dissipation < 0 ||
      extinction < 0
    )
      throw Error('Invalid vapour volume')
    this.low = new Vector3(a, b, c)
    this.scale = new Vector3(1 / (x - a), 1 / (y - b), 1 / (z - c))
    this.tint = new Vector3(...tint)
    this.cells = [...cells]
    this.drift = [...drift]
    this.lift = lift
    this.extinction = extinction
    this.dissipation = dissipation
    this.data = new Float32Array(n)
    this.next = new Float32Array(n)
    this.dew = new Float32Array(n)
    this.bytes = new Uint8Array(2 * n)
    const t = (this.texture = new Data3DTexture(this.bytes, ...cells))
    t.format = RGFormat
    t.minFilter = t.magFilter = LinearFilter
    t.unpackAlignment = 1
    t.needsUpdate = true
  }
  add(at: V3, radius: number, rate = 2) {
    if (![...at, radius, rate].every(Number.isFinite) || radius <= 0 || rate < 0)
      throw Error('Invalid steam source')
    const vent: Vent = { at: [...at], radius, rate }
    this.vents.add(vent)
    return vent
  }
  private paint(at: V3, r: number, dose: number) {
    const [a, b, c] = this.cells,
      X = this.scale.x * a,
      Y = this.scale.y * b,
      Z = this.scale.z * c
    const x = (at[0] - this.low.x) * X - 0.5,
      y = (at[1] - this.low.y) * Y - 0.5,
      z = (at[2] - this.low.z) * Z - 0.5
    const rx = Math.max(1.05, r * X),
      ry = Math.max(1.05, r * Y),
      rz = Math.max(1.05, r * Z)
    for (let k = Math.max(0, Math.floor(z - rz)); k <= Math.min(c - 1, z + rz); k++)
      for (let j = Math.max(0, Math.floor(y - ry)); j <= Math.min(b - 1, y + ry); j++)
        for (let i = Math.max(0, Math.floor(x - rx)); i <= Math.min(a - 1, x + rx); i++) {
          const w = 1 - ((x - i) / rx) ** 2 - ((y - j) / ry) ** 2 - ((z - k) / rz) ** 2
          const cell = i + a * (j + b * k)
          if (w > 0) this.data[cell] = Math.min(1, this.data[cell] + w * w * dose)
        }
  }
  burst(at: V3, radius: number, amount = 1) {
    if (![...at, radius, amount].every(Number.isFinite) || radius <= 0 || amount < 0)
      throw Error('Invalid steam burst')
    this.paint(at, radius, amount)
    this.publish()
  }
  private publish() {
    for (let i = 0; i < this.data.length; i++) {
      this.bytes[i * 2] = Math.round(255 * this.data[i])
      this.bytes[i * 2 + 1] = Math.round(255 * this.dew[i])
    }
    this.texture.needsUpdate = true
  }
  private read(x: number, y: number, z: number) {
    const [a, b, c] = this.cells
    if (x <= -1 || x >= a || y <= -1 || y >= b || z <= -1 || z >= c) return 0
    const f = clamp(x + 1) * clamp(y + 1) * clamp(z + 1) * clamp(a - x) * clamp(b - y) * clamp(c - z)
    x = clamp(x, 0, a - 1.00001)
    y = clamp(y, 0, b - 1.00001)
    z = clamp(z, 0, c - 1.00001)
    const i = x | 0,
      j = y | 0,
      k = z | 0,
      n = i + a * (j + b * k),
      m = n + a * b,
      d = this.data
    x -= i
    y -= j
    z -= k
    return (
      f *
      ((1 - z) * ((1 - y) * (d[n] * (1 - x) + d[n + 1] * x) + y * (d[n + a] * (1 - x) + d[n + a + 1] * x)) +
        z * ((1 - y) * (d[m] * (1 - x) + d[m + 1] * x) + y * (d[m + a] * (1 - x) + d[m + a + 1] * x)))
    )
  }
  densityAt([x, y, z]: V3) {
    return this.read(
      (x - this.low.x) * this.scale.x * this.cells[0] - 0.5,
      (y - this.low.y) * this.scale.y * this.cells[1] - 0.5,
      (z - this.low.z) * this.scale.z * this.cells[2] - 0.5,
    )
  }
  advance(dt: number) {
    if (!Number.isFinite(dt) || dt < 0) throw Error('Invalid vapour timestep')
    this.residue += Math.min(dt, 1)
    if (this.residue + 1e-10 < step) return
    const [nx, ny, nz] = this.cells,
      dx = nx * this.scale.x,
      dy = ny * this.scale.y,
      dz = nz * this.scale.z
    const damping = Math.exp(-step * this.dissipation)
    while (this.residue + 1e-10 >= step) {
      this.clock += step
      this.residue -= step
      const t = this.clock
      for (let z = 0, k = 0; z < nz; z++) {
        const eddy = Math.sin((z / dz) * 3.1 + t * 0.61)
        for (let y = 0; y < ny; y++) {
          const cross = Math.sin((y / dy) * 4.5 - 2.2 * t)
          const vx = this.drift[0] + 0.14 * cross + 0.095 * eddy
          for (let x = 0; x < nx; x++, k++) {
            const swirl = Math.sin((x / dx) * 4.17 + t * 0.83)
            const vy = this.drift[1] + this.lift * (0.29 + 0.71 * this.data[k]) + 0.127 * swirl - 0.09 * eddy
            const vz = this.drift[2] + 0.16 * swirl - 0.122 * cross
            const d = this.read(x - dx * step * vx, y - dy * step * vy, z - dz * step * vz) * damping
            this.next[k] = d
            const q = this.dew[k]
            this.dew[k] = clamp(q + (d - q) * step * (d > q ? 1.54 : 0.159))
          }
        }
      }
      const temp = this.data
      this.data = this.next
      this.next = temp
      for (const v of this.vents) if (v.rate > 0) this.paint(v.at, v.radius, v.rate * step)
    }
    this.publish()
  }
  clear() {
    this.data.fill(0)
    this.dew.fill(0)
    this.publish()
    this.residue = this.clock = 0
  }
  dispose() {
    this.texture.dispose()
    this.vents.clear()
  }
}
