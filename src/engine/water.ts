import { Vector4 } from 'three'
import { clamp } from './math'
import { WetFloor, type WetFloorOptions } from './wetness'
import { FX, type V3, type WorldData } from './types'
import { WaterSurface, type WaterOptions } from './water-surface'
import type { MaterialFinishes } from './finishes'

type Noise = { data: ArrayLike<number>; width: number; height: number }
const lifetime = 1.48
const capacity = 6

function smooth(a: number, b: number, x: number) {
  const u = clamp((x - a) / (b - a))
  return u * u * (3 - 2 * u)
}

/** CPU equivalent of linear filtering and repeat wrapping in the ground
 * shader. A step samples a broad area, so ignore the last few mm of relief. */
function sample(tex: Noise, u: number, v: number, channel: number) {
  const { width: w, height: h, data } = tex
  const x = (u - Math.floor(u)) * w - 0.5,
    y = (v - Math.floor(v)) * h - 0.5
  const i = Math.floor(x),
    j = Math.floor(y),
    a = x - i,
    b = y - j
  const left = (i + w) % w,
    right = (i + 1) % w,
    bottom = (j + h) % h,
    top = (j + 1) % h
  const pixel = (x: number, y: number) => data[(y * w + x) * 4 + channel]
  return (
    ((pixel(left, bottom) * (1 - a) + pixel(right, bottom) * a) * (1 - b) +
      (pixel(left, top) * (1 - a) + pixel(right, top) * a) * b) /
    255
  )
}

/** Dispatch impacts to simulated water or the bounded wet-material queue. */
export class WaterField {
  /** One local run-off simulation. Passing no options removes it. */
  floor?: WetFloor
  wetFloor(options: WetFloorOptions): WetFloor
  wetFloor(): undefined
  wetFloor(options?: WetFloorOptions) {
    return (this.floor = options ? new WetFloor(options) : undefined)
  }
  private readonly bodies = new Set<WaterSurface>()
  get surfaces(): ReadonlySet<WaterSurface> {
    return this.bodies
  }
  add(options: WaterOptions) {
    const surface = new WaterSurface(options)
    this.bodies.add(surface)
    return surface
  }
  remove(surface: WaterSurface) {
    return this.bodies.delete(surface)
  }
  /** First water body containing this world-space point, including free volumes. */
  mediumAt(point: V3) {
    for (const body of this.bodies) if (body.submerged(point)) return body
  }
  private contact(point: V3) {
    const [x, y, z] = point
    for (const body of this.bodies) {
      const volume = body.volumeAt(point)
      if (volume) return volume
      if (y < body.restLevel - body.depth - 0.02 || y > body.restLevel + body.swell + body.displacementLimit + 0.05)
        continue
      const height = body.heightAt(x, z)
      if (height !== undefined && y <= Math.max(body.level, height) + 0.05) return body
    }
  }
  rainWetness = 0
  exposedAt?: (x: number, y: number, z: number) => boolean
  readonly fronts = Array.from({ length: capacity }, () => new Vector4())
  readonly heights = new Float32Array(capacity)
  private readonly impacts: { point: V3; strength: number; age: number }[] = []
  constructor(
    private readonly world: Pick<WorldData, 'receivers' | 'finishes'>,
    private readonly noise: Noise,
    private readonly finishes?: MaterialFinishes,
  ) {}
  get count() {
    return this.impacts.length
  }

  /** Wetness in the range [0,1] on a wet material or in simulated water. */
  wetness(point: V3) {
    return this.contact(point) ? 1 : this.materialWetness(point)
  }
  private materialWetness([x, y, z]: V3) {
    const film = this.floor?.wetness([x, y, z])
    if (film !== undefined && !this.world.finishes?.length) return film
    for (const { bounds: b, plane, wet = 1, fx, finish } of this.world.receivers) {
      if (x < b[0] || x > b[3] || y < b[1] - 0.02 || y > b[4] + 0.02 || z < b[2] || z > b[5]) continue
      if (fx === FX.water) return film ?? wet
      if (!finish && film !== undefined) return film
      const u = (x + 0.27 * z) * 0.083 + 0.2,
        v = (z - x * 0.16) * 0.083 + 0.07
      const a = (x + z * 0.39) * 0.386 + 0.41,
        c = (z + x * 0.21) * 0.386 + 0.21
      const tide = 0.59 * sample(this.noise, u, v, 0) + 0.24 * sample(this.noise, u, v, 1)
      const grit = 0.13 * sample(this.noise, a, c, 1) + 0.08 * sample(this.noise, a, c, 2)
      const settings = finish ? (this.finishes?.at(finish) ?? this.world.finishes?.[finish - 1]) : undefined
      if (settings) {
        const water = film ?? (this.exposedAt?.(x, y, z) ? this.rainWetness : 0)
        const coverage = Math.max(settings.puddles ?? 0, water)
        const pools =
          smooth(0.82 - 0.56 * coverage, 0.9 - 0.56 * coverage, tide + grit + 0.0375) * smooth(0, 0.1, coverage)
        return Math.max(water, wet * pools, settings.wetness ?? 0)
      }
      const edge = fx === FX.pool || (fx === undefined && plane === 1) ? 0.577 : fx === FX.ground ? 0.712 : 0.655
      const puddle =
        this.rainWetness && this.exposedAt?.(x, y, z) ? this.rainWetness * (fx === FX.ground ? 0.142 : 0.104) : 0
      return wet * smooth(edge - 0.025, edge + 0.042, tide + grit + 0.075 * 0.5 + puddle)
    }
    return film ?? 0
  }
  /** Return local wetness so one event can inform both sound and visuals. */
  disturb(point: V3, strength = 1) {
    const surface = this.contact(point)
    if (surface) {
      if (strength > 0 && Number.isFinite(strength)) {
        if (surface instanceof WaterSurface) surface.disturb(point[0], point[2], strength, 0.29, 0.11 * strength)
        else {
          const [x, y, z] = surface.position
          const s = (Math.min(3, strength) * 0.52) / surface.radius
          surface.impulse([(x - point[0]) * s, (y - point[1] + surface.radius * 0.29) * s, (z - point[2]) * s])
        }
      }
      return 1
    }
    const wet = this.materialWetness(point)
    if (wet > 0.04 && strength > 0) {
      if (this.count === capacity) this.impacts.shift()
      this.impacts.push({ point: [...point], strength: Math.min(strength, 3) * Math.sqrt(wet), age: 0 })
    }
    return wet
  }
  /** @internal Reuse the same uniform arrays every frame. */
  advance(dt: number, rain = 0) {
    this.floor?.advance(dt, rain, this.exposedAt)
    for (const surface of this.bodies) surface.advance(dt, rain, this.exposedAt)
    for (const wave of this.impacts) wave.age += dt
    while (this.count && this.impacts[0].age >= lifetime) this.impacts.shift()
    for (let i = 0; i < this.count; i++) {
      const { point: p, strength, age } = this.impacts[i]
      const radius = 0.035 + 1.24 * age - 0.223 * age * age
      this.fronts[i].set(p[0], p[1], p[2], radius)
      this.heights[i] = (strength * (1 - age / lifetime) ** 2) / (0.7 + radius)
    }
  }
  clear() {
    this.floor?.clear()
    for (const surface of this.bodies) surface.clear()
    this.impacts.length = 0
  }
}
