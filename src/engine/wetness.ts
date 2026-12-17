import { DataTexture, RGFormat, Vector2, Vector4 } from 'three'
import type { DrawDevice } from './device'
import { clamp } from './math'
import type { V2, V3 } from './types'
import type { Shelter } from './shelter'
export interface WetFloorOptions {
  /** World-space [left, near, right, far] in metres, with positive extents. */
  bounds: [number, number, number, number]
  level: number
  cells?: V2
  /** Metres relative to level, or null for a sealed cell. */
  elevation?: (x: number, z: number) => number | null
  /** Local sink in millimetres per second, e.g. a floor drain. */
  drain?: (x: number, z: number) => number
  /** Rainfall at full rain and evaporation, in mm/s of simulation time. */
  rainRate?: number
  evaporation?: number
}
const tick = 1 / 24
const cellLimit = 256
/** A shallow water film over one heightfield. Every flux belongs to two
 * neighbours with opposite signs. The outflow bound prevents a four-way
 * junction from removing more mass than it has, even on a steep step. */
export class WetFloor {
  readonly rect = new Vector4()
  readonly grid = new Vector4()
  readonly level: number
  readonly nx: number
  readonly nz: number
  readonly dx: number
  readonly dz: number
  private readonly water: Float32Array
  private readonly terrain: Float32Array
  private readonly drain: Float32Array
  private readonly change: Float32Array
  private time = 0
  revision = 0
  rainRate: number
  evaporation: number
  constructor(options: WetFloorOptions) {
    const {
      bounds: [x, z, X, Z],
      level,
      cells: [nx, nz] = [96, 96],
      elevation,
      drain,
      rainRate = 0.24,
      evaporation = 0.022,
    } = options
    if (
      ![x, z, X, Z, level, nx, nz, rainRate, evaporation].every(Number.isFinite) ||
      X <= x ||
      Z <= z ||
      !Number.isInteger(nx) ||
      !Number.isInteger(nz) ||
      nx < 2 ||
      nz < 2 ||
      nx > cellLimit ||
      nz > cellLimit ||
      rainRate < 0 ||
      evaporation < 0
    )
      throw Error('Invalid wet floor')
    this.level = level
    this.nx = nx
    this.nz = nz
    this.rainRate = rainRate
    this.evaporation = evaporation
    this.dx = (X - x) / nx
    this.dz = (Z - z) / nz
    this.rect.set(x, z, 1 / (X - x), 1 / (Z - z))
    this.grid.set(nx, nz, level, 0)
    this.water = new Float32Array(nx * nz)
    this.terrain = new Float32Array(nx * nz)
    this.drain = new Float32Array(nx * nz)
    this.change = new Float32Array(nx * nz)
    for (let i = 0; i < nx * nz; i++) {
      const u = x + ((i % nx) + 0.5) * this.dx,
        v = z + (Math.floor(i / nx) + 0.5) * this.dz
      const h = elevation ? elevation(u, v) : 0
      const rate = drain?.(u, v) ?? 0
      if ((h !== null && (!Number.isFinite(h) || Math.abs(h) > 0.5)) || !Number.isFinite(rate) || rate < 0)
        throw Error('Use finite drain rates and elevations within half a metre of level')
      this.terrain[i] = h === null ? Infinity : h * 1000
      this.drain[i] = rate
    }
  }
  /** Volume held on the surface, in litres. */
  get litres() {
    let ml = 0
    for (const value of this.water) ml += value
    return ml * this.dx * this.dz
  }
  private cell(x: number, z: number) {
    const i = Math.floor((x - this.rect.x) / this.dx),
      j = Math.floor((z - this.rect.y) / this.dz)
    return i >= 0 && i < this.nx && j >= 0 && j < this.nz ? i + j * this.nx : -1
  }
  /** Ground elevation in world metres, excluding standing water.
   * Sealed cells and points off the floor have no elevation. */
  elevationAt(x: number, z: number) {
    const height = this.terrain[this.cell(x, z)]
    if (Number.isFinite(height)) return this.level + height * 0.001
  }
  /** Spill a measured volume. Returns false outside the sheet or on a barrier. */
  pour(x: number, z: number, litres: number) {
    if (!Number.isFinite(litres) || litres < 0) throw Error('Use a positive spill volume')
    const k = this.cell(x, z)
    if (k < 0 || !Number.isFinite(this.terrain[k])) return false
    this.water[k] += litres / (this.dx * this.dz)
    this.revision++
    return true
  }
  /** Standing water in millimetres. Undefined leaves unrelated floors alone. */
  depthAt(x: number, z: number, y?: number) {
    const k = this.cell(x, z)
    if (
      k < 0 ||
      !Number.isFinite(this.terrain[k]) ||
      (y !== undefined && Math.abs(y - this.level - this.terrain[k] * 0.001) > 0.085)
    )
      return
    return this.water[k]
  }
  wetness([x, y, z]: V3) {
    const d = this.depthAt(x, z, y)
    return d === undefined ? undefined : clamp(d / 1.6)
  }
  clear() {
    this.water.fill(0)
    this.time = 0
    this.revision++
  }
  private flux(i: number, j: number, rate: number) {
    const water = this.water,
      h = this.terrain
    if (!Number.isFinite(h[i] + h[j])) return
    const head = water[i] + h[i] - water[j] - h[j]
    const amount = clamp(head * rate, -water[j] * 0.245, water[i] * 0.245)
    this.change[i] -= amount
    this.change[j] += amount
  }
  advance(dt: number, rain = 0, exposed?: (x: number, y: number, z: number) => boolean) {
    if (
      ![dt, rain, this.evaporation, this.rainRate].every(Number.isFinite) ||
      dt < 0 ||
      this.evaporation < 0 ||
      this.rainRate < 0
    )
      throw Error('Invalid wet floor rates')
    this.time += Math.min(1, dt)
    const { water, nx, nz, dx, dz, terrain } = this
    const flowX = Math.min(0.215, (tick * 0.68) / dx),
      flowZ = Math.min(0.215, (tick * 0.68) / dz)
    const mm = clamp(rain) * this.rainRate * tick
    while (this.time >= tick - 1e-10) {
      this.time -= tick
      this.change.fill(0)
      for (let j = 0, k = 0; j < nz; j++)
        for (let i = 0; i < nx; i++, k++) {
          if (!Number.isFinite(terrain[k])) continue
          if (i + 1 < nx) this.flux(k, k + 1, flowX)
          if (j + 1 < nz) this.flux(k, k + nx, flowZ)
          if (
            mm &&
            (!exposed ||
              exposed(this.rect.x + (i + 0.5) * dx, this.level + terrain[k] * 0.001, this.rect.y + (j + 0.5) * dz))
          )
            this.change[k] += mm
        }
      for (let i = 0; i < water.length; i++)
        water[i] = Math.max(0, water[i] + this.change[i] - tick * (this.evaporation + this.drain[i]))
      this.revision++
    }
  }
  /** @internal Encode depth and receiver elevation for the wet shader. */
  write(bytes: Uint8Array) {
    for (let i = 0; i < this.water.length; i++) {
      bytes[i * 2] = Math.round(255 * clamp(this.water[i] / 1.6))
      bytes[i * 2 + 1] = Number.isFinite(this.terrain[i]) ? 128 + Math.round(0.25 * this.terrain[i]) : 0
    }
  }
}
/** @internal Share the weather-cover sampler. Only upload changed water
 * rows, keeping large static roofs resident on a 16-sampler WebGL 2 GPU. */
export class WetAtlas {
  readonly texture: DataTexture
  private readonly patch: DataTexture
  private readonly pixels: Uint8Array<ArrayBuffer>
  readonly scale = new Vector2(1, 1)
  private readonly offset = new Vector2()
  private revision = -1
  constructor(
    readonly field: WetFloor,
    readonly shelter?: Shelter,
  ) {
    const w = Math.max(shelter?.width ?? 0, field.nx),
      y = shelter?.height ?? 0,
      h = y + field.nz
    const bytes = new Uint8Array(w * h * 2)
    if (shelter) {
      const image = shelter.texture.image.data!
      for (let j = 0; j < y; j++)
        bytes.set(image.subarray(j * shelter.width * 2, (j + 1) * shelter.width * 2), j * w * 2)
      this.scale.set(shelter.width / w, y / h)
    }
    this.offset.y = y
    field.grid.w = y
    this.texture = new DataTexture(bytes, w, h, RGFormat)
    this.texture.needsUpdate = true
    this.pixels = new Uint8Array(field.nx * field.nz * 2)
    this.patch = new DataTexture(this.pixels, field.nx, field.nz, RGFormat)
  }
  refresh() {
    this.revision = -1
  }
  update(gpu: DrawDevice) {
    if (this.field.revision === this.revision) return
    this.field.write(this.pixels)
    gpu.initTexture(this.texture)
    gpu.copyTextureToTexture(this.patch, this.texture, null, this.offset)
    this.revision = this.field.revision
  }
  dispose() {
    this.texture.dispose()
    this.patch.dispose()
  }
}
