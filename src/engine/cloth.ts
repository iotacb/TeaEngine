import { Box3, Triangle, Vector3, type Ray } from 'three'
import { clamp, TAU } from './math'
import type { V2, V3 } from './types'
import type { Walker } from './walk'
import type { Actor } from './actors'

export interface ClothOptions {
  /** Centre of the top edge, width and hanging length, all in metres. */
  top: V3
  size: V2
  /** Starting orientation in radians. A positive pitch turns the hem towards -Z. */
  yaw?: number
  pitch?: number
  /** Numbers of horizontal and vertical intervals. */
  segments?: V2
  /** Vertical pleats. The folded span remains size[0]. */
  folds?: number
  foldDepth?: number
  /** Pinned vertices as [column, row], or a standard attachment. */
  pins?: 'top' | 'corners' | 'left' | 'none' | V2[]
  /** Damping in inverse seconds, bend resistance from 0 to 1. */
  damping?: number
  bend?: number
  gravity?: V3
  wind?: V3
  /** Contact padding and an optional horizontal support in world metres. */
  thickness?: number
  floor?: number
  /** Fabric and optional woven edge colours in sRGB hex. */
  color?: number
  trim?: number
  opacity?: number
  casts?: boolean
  reflected?: boolean
}

/** A sphere, vertical capsule (total height includes both caps) or world box. */
export type ClothCollider = { center: V3; radius: number; height?: number } | { min: V3; max: V3 }
export type ClothContact = { cloth: Cloth; point: V3; normal: V3; depth: number }
/** First contact along a sphere's path. The normal points from the sheet
 * towards the sphere. The centre includes the fabric's contact padding. */
export type ClothSweep = { cloth: Cloth; fraction: number; point: V3; normal: V3; center: V3 }

const step = 1 / 90
const iterations = 5
type Shape = { center: V3; half: V3; radius: number }
type Binding = {
  source: () => ClothCollider | undefined
  notify?: (contact: ClothContact) => void
  previous?: Shape
  next?: Shape
  contact?: ClothContact
}

function shape(collider: ClothCollider): Shape {
  if ('radius' in collider) {
    const { center, radius, height = radius * 2 } = collider
    if (!center.every(Number.isFinite) || !(radius > 0) || !Number.isFinite(height) || height < 2 * radius)
      throw RangeError('Invalid cloth sphere or capsule')
    return { center: [...center], half: [0, height / 2 - radius, 0], radius }
  }
  const { min, max } = collider
  if (!min.every(Number.isFinite) || !max.every((v, i) => Number.isFinite(v) && v >= min[i]))
    throw RangeError('Invalid cloth box')
  const half = max.map((v, i) => (v - min[i]) * 0.5) as V3
  return { center: min.map((v, i) => v + half[i]) as V3, half, radius: 0 }
}

function validColor(c: number) {
  return Number.isInteger(c) && c >= 0 && c <= 0xffffff
}

/** A rectangular sheet of particles with structural, shear and bend
 * constraints. Positions are kept in world metres throughout the solve. */
export class Cloth {
  readonly columns: number
  readonly rows: number
  readonly color: number
  readonly trim?: number
  readonly opacity: number
  readonly casts: boolean
  readonly reflected: boolean
  readonly wind: V3
  readonly gravity: V3
  readonly thickness: number
  private readonly floor: number
  private readonly decay: number
  /** @internal Shared with the dynamic vertex buffer. */
  readonly positions: Float32Array
  /** @internal */
  revision = 0
  private readonly box = new Box3()
  private bounded = -1
  /** @internal Share the mesh bounds across collision substeps and rendering. */
  get bounds() {
    if (this.bounded !== this.revision) {
      this.box.setFromArray(this.positions)
      this.bounded = this.revision
    }
    return this.box
  }
  private readonly previous: Float32Array
  private readonly rest: Float32Array
  private readonly fixed: Uint8Array
  private readonly initialPins: Uint8Array
  private readonly links: Float32Array
  private clock = 0

  constructor(options: ClothOptions) {
    const {
      top,
      size: [width, height],
      yaw = 0,
      pitch = 0,
      segments = [20, 24],
      folds = 0,
      foldDepth = 0.045,
      damping = 2.35,
      bend = 0.32,
      pins = 'top',
      thickness = 0.018,
      floor,
      color = 0xebe4d3,
      opacity = 1,
      trim,
    } = options
    if (
      !top.every(Number.isFinite) ||
      ![width, height, yaw, pitch].every(Number.isFinite) ||
      width <= 0 ||
      height <= 0
    )
      throw RangeError('Invalid cloth pose or size')
    if (
      !segments.every(n => Number.isInteger(n) && n >= 2 && n <= 96) ||
      !Number.isInteger(folds) ||
      folds < 0 ||
      folds * 3 > segments[0] ||
      !Number.isFinite(foldDepth) ||
      foldDepth < 0 ||
      (folds && foldDepth > width)
    )
      throw RangeError('Use 2 to 96 cloth segments per axis and at least three per fold')
    if (!Array.isArray(pins) && !['top', 'left', 'corners', 'none'].includes(pins))
      throw RangeError('Invalid cloth attachment')
    if (
      !(damping >= 0 && damping <= 100 && bend >= 0 && bend <= 1 && thickness >= 0 && thickness <= 1) ||
      (floor !== undefined && !Number.isFinite(floor))
    )
      throw RangeError('Invalid cloth dynamics')
    if (!validColor(color) || (trim !== undefined && !validColor(trim)) || !(opacity > 0 && opacity <= 1))
      throw RangeError('Invalid cloth colour or opacity')
    this.gravity = [...(options.gravity ?? [0, -9.81, 0])]
    this.wind = [...(options.wind ?? [0, 0, 0])]
    if (!this.gravity.every(Number.isFinite) || !this.wind.every(Number.isFinite))
      throw RangeError('Invalid cloth acceleration')
    this.color = color
    this.trim = trim
    this.opacity = opacity
    this.casts = options.casts ?? opacity >= 0.85
    this.reflected = options.reflected ?? true
    this.decay = Math.exp(-damping * step)
    this.floor = floor ?? -Infinity
    this.thickness = thickness
    const columns = (this.columns = segments[0] + 1),
      rows = (this.rows = segments[1] + 1)
    const rest = (this.rest = new Float32Array(columns * rows * 3))
    const fixed = (this.fixed = new Uint8Array(columns * rows))
    const c = Math.cos(yaw),
      s = Math.sin(yaw),
      a = Math.cos(pitch),
      b = Math.sin(pitch)
    const links: number[] = []
    const link = (i: number, j: number, strength: number) => {
      const x = rest[i] - rest[j],
        y = rest[i + 1] - rest[j + 1],
        z = rest[i + 2] - rest[j + 2]
      links.push(i, j, Math.hypot(x, y, z), strength)
    }
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < columns; i++) {
        const k = j * columns + i,
          u = i / segments[0],
          v = j / segments[1]
        const x = (u - 0.5) * width,
          y = -height * v,
          z = foldDepth * Math.sin(TAU * folds * u)
        const depth = y * b + z * a
        rest.set([top[0] + c * x + s * depth, top[1] + a * y - b * z, top[2] - s * x + c * depth], 3 * k)
        if (
          (!j && (pins === 'top' || (pins === 'corners' && (!i || i === columns - 1)))) ||
          (!i && pins === 'left')
        )
          fixed[k] = 1
        const p = 3 * k,
          above = p - 3 * columns
        if (i) link(p, p - 3, 1)
        if (j) link(p, above, 1)
        if (i && j) {
          link(p, above - 3, 0.62)
          link(p - 3, above, 0.62)
        }
        if (i > 1 && bend) link(p, p - 6, bend)
        if (j > 1 && bend) link(p, above - 3 * columns, bend)
      }
    if (Array.isArray(pins)) for (const [x, y] of pins) fixed[this.index(x, y)] = 1
    this.initialPins = fixed.slice()
    this.links = new Float32Array(links)
    this.positions = rest.slice()
    this.previous = rest.slice()
  }

  private index(column: number, row: number) {
    if (
      !Number.isInteger(column) ||
      !Number.isInteger(row) ||
      column < 0 ||
      column >= this.columns ||
      row < 0 ||
      row >= this.rows
    )
      throw RangeError('Cloth vertex outside the sheet')
    return column + this.columns * row
  }

  point(column: number, row: number): V3 {
    const i = 3 * this.index(column, row),
      p = this.positions
    return [p[i], p[i + 1], p[i + 2]]
  }

  pinned(column: number, row: number) {
    return !!this.fixed[this.index(column, row)]
  }

  /** Attach a vertex at its current position or a new world-space point. */
  pin(column: number, row: number, point?: V3) {
    const i = this.index(column, row)
    if (point && !point.every(Number.isFinite)) throw RangeError('Invalid cloth pin')
    this.fixed[i] = 1
    if (point) this.positions.set(point, i * 3)
    for (let j = i * 3; j < i * 3 + 3; j++) this.previous[j] = this.positions[j]
    this.revision++
  }

  unpin(column: number, row: number) {
    this.fixed[this.index(column, row)] = 0
  }

  /** Add a smooth patch of velocity in m/s without moving the attachments. */
  impulse(point: V3, velocity: V3, radius = 0.36) {
    if (
      !point.every(Number.isFinite) ||
      !velocity.every(Number.isFinite) ||
      !(radius > 0 && Number.isFinite(radius))
    )
      throw RangeError('Invalid cloth impulse')
    const p = this.positions
    let hit = false
    for (let i = 0; i < p.length; i += 3) {
      if (this.fixed[i / 3]) continue
      const dx = p[i] - point[0],
        dy = p[i + 1] - point[1],
        dz = p[i + 2] - point[2]
      const w = 1 - (dx * dx + dy * dy + dz * dz) / (radius * radius)
      if (w <= 0) continue
      for (let j = 0; j < 3; j++) this.previous[i + j] -= velocity[j] * w * w * step
      hit = true
    }
    return hit
  }

  reset() {
    this.positions.set(this.rest)
    this.previous.set(this.rest)
    this.fixed.set(this.initialPins)
    this.clock = 0
    this.revision++
  }

  private constrain(reverse: boolean) {
    const l = this.links,
      p = this.positions,
      f = this.fixed
    for (let i = reverse ? l.length - 4 : 0; i >= 0 && i < l.length; i += reverse ? -4 : 4) {
      const a = l[i],
        b = l[i + 1],
        wa = 1 - f[a / 3],
        wb = 1 - f[b / 3]
      if (!wa && !wb) continue
      const x = p[b] - p[a],
        y = p[b + 1] - p[a + 1],
        z = p[b + 2] - p[a + 2]
      const length = Math.sqrt(x * x + y * y + z * z)
      if (length < 1e-8) continue
      const bias = ((1 - l[i + 2] / length) * l[i + 3]) / (wa + wb)
      const u = bias * wa,
        v = bias * wb
      p[a] += x * u
      p[a + 1] += y * u
      p[a + 2] += z * u
      p[b] -= x * v
      p[b + 1] -= y * v
      p[b + 2] -= z * v
    }
  }

  // A capsule is a rounded line segment. A box uses the same closest
  // point calculation with three extents and only the fabric padding.
  private collide(binding: Binding, start: number, end: number) {
    const { center, half, radius } = binding.next!,
      prev = binding.previous!.center
    const r = radius + this.thickness,
      p = this.positions
    const dx = center[0] - prev[0],
      dy = center[1] - prev[1],
      dz = center[2] - prev[2]
    // Sample rapidly moving contacts between fixed ticks.
    const spacing = Math.max(0.012, Math.min(...half) + r)
    const samples = Math.min(32, Math.max(1, Math.ceil((Math.hypot(dx, dy, dz) * (end - start)) / spacing)))
    for (let n = 1; n <= samples; n++) {
      const t = start + ((end - start) * n) / samples
      const x = prev[0] + dx * t,
        y = prev[1] + dy * t,
        z = prev[2] + dz * t
      for (let k = 0; k < p.length; k += 3) {
        if (this.fixed[k / 3]) continue
        const a = p[k] - x,
          b = p[k + 1] - y,
          c = p[k + 2] - z
        if (Math.abs(a) >= half[0] + r || Math.abs(b) >= half[1] + r || Math.abs(c) >= half[2] + r) continue
        let u = a - clamp(a, -half[0], half[0]),
          v = b - clamp(b, -half[1], half[1]),
          w = c - clamp(c, -half[2], half[2])
        const dd = u * u + v * v + w * w
        if (dd >= r * r && dd > 0) continue
        let depth: number
        if (dd > 1e-12) {
          const d = Math.sqrt(dd)
          depth = r - d
          u /= d
          v /= d
          w /= d
        } else {
          const ex = half[0] - Math.abs(a),
            ey = half[1] - Math.abs(b),
            ez = half[2] - Math.abs(c)
          const axis = Math.min(ex, ey, ez)
          depth = r + axis
          if (axis === ez) w = Math.sign(c) || Math.sign(dz) || 1
          else if (axis === ex) u = Math.sign(a) || Math.sign(dx) || 1
          else v = Math.sign(b) || Math.sign(dy) || 1
        }
        p[k] += u * depth
        p[k + 1] += v * depth
        p[k + 2] += w * depth
        if (binding.notify && (!binding.contact || binding.contact.depth < depth))
          binding.contact = { cloth: this, point: [p[k], p[k + 1], p[k + 2]], normal: [u, v, w], depth }
      }
    }
  }

  /** @internal */
  tick(bindings: ReadonlySet<Binding>, start: number, end: number) {
    this.clock += step
    const p = this.positions,
      old = this.previous,
      wind = this.wind
    const flutter = wind[0] !== 0 || wind[1] !== 0 || wind[2] !== 0
    for (let i = 0; i < p.length; i += 3) {
      if (this.fixed[i / 3]) continue
      const gust = flutter
        ? 1 +
          0.31 * Math.sin(p[i] * 2.33 + p[i + 1] * 1.8 + this.clock * 3.1) +
          0.22 * Math.sin(p[i + 2] * 3.6 - this.clock * 5.2)
        : 0
      for (let j = 0; j < 3; j++) {
        const k = i + j,
          x = p[k],
          velocity = clamp(x - old[k], -0.14, 0.14)
        old[k] = x
        p[k] = x + velocity * this.decay + (this.gravity[j] + wind[j] * gust) * step * step
      }
    }
    for (let it = 0; it < iterations; it++) {
      this.constrain(it % 2 === 1)
      for (const binding of bindings) if (binding.next) this.collide(binding, it === 0 ? start : end, end)
      if (this.floor !== -Infinity)
        for (let k = 1; k < p.length; k += 3) {
          if (!this.fixed[(k - 1) / 3]) p[k] = Math.max(this.floor + this.thickness, p[k])
        }
    }
    this.revision++
  }
}

// Use the very same diagonal as the rendered sheet. A pin is still part
// of the surface, even though no force can move the pinned particle.
function triangles(cloth: Cloth, test: (a: number, b: number, c: number) => void) {
  const { columns, rows } = cloth
  for (let y = 1; y < rows; y++)
    for (let x = 1; x < columns; x++) {
      const k = y * columns + x
      test(k - columns - 1, k - 1, k - columns)
      test(k - 1, k, k - columns)
    }
}

/** Renderer-owned cloth simulation, also usable independently of WebGL. */
export class ClothField {
  private readonly items = new Set<Cloth>()
  private readonly bindings = new Set<Binding>()
  private remainder = 0

  get sheets(): ReadonlySet<Cloth> {
    return this.items
  }

  add(options: ClothOptions) {
    const cloth = new Cloth(options)
    this.items.add(cloth)
    return cloth
  }

  remove(cloth: Cloth) {
    return this.items.delete(cloth)
  }

  /** Nearest intersection with a deformed triangle, from either side.
   * The returned corner is the closest vertex for pinning or grabbing. */
  pick(ray: Ray, maxDistance = Infinity) {
    const a = new Vector3(),
      b = new Vector3(),
      c = new Vector3(),
      hit = new Vector3()
    let result: { cloth: Cloth; point: V3; column: number; row: number; distance: number } | undefined
    for (const cloth of this.items) {
      const { positions: p, columns: n } = cloth
      const test = (i: number, j: number, k: number) => {
        a.fromArray(p, 3 * i)
        b.fromArray(p, 3 * j)
        c.fromArray(p, 3 * k)
        if (!ray.intersectTriangle(a, b, c, false, hit)) return
        const distance = hit.distanceTo(ray.origin)
        if (distance > maxDistance) return
        const u = a.distanceToSquared(hit),
          v = b.distanceToSquared(hit),
          w = c.distanceToSquared(hit)
        const nearest = u < v ? (u < w ? i : k) : v < w ? j : k
        maxDistance = distance
        result = { cloth, point: hit.toArray(), column: nearest % n, row: Math.floor(nearest / n), distance }
      }
      triangles(cloth, test)
    }
    return result
  }

  /** Sweep against the current pose, including faces, edges and corners.
   * This query does not move either body. Use the result for a game's
   * bounce/slide response and apply an impulse to the sheet if desired. */
  sweepSphere(from: V3, to: V3, radius: number): ClothSweep | undefined {
    if (!from.every(Number.isFinite) || !to.every(Number.isFinite) || !Number.isFinite(radius) || radius <= 0)
      throw RangeError('Invalid cloth sphere sweep')
    const start = new Vector3(...from),
      end = new Vector3(...to),
      travel = end.clone().sub(start),
      bounds = new Box3(),
      face = new Triangle(),
      center = new Vector3(),
      point = new Vector3(),
      normal = new Vector3()
    let result: ClothSweep | undefined
    let limit = 1,
      overlap = -Infinity
    for (const cloth of this.items) {
      const r = radius + cloth.thickness,
        p = cloth.positions
      bounds.makeEmpty().expandByPoint(start).expandByPoint(end).expandByScalar(r)
      if (!bounds.intersectsBox(cloth.bounds)) continue
      triangles(cloth, (i, j, k) => {
        const { min, max } = bounds
        const { a, b, c } = face
        a.fromArray(p, 3 * i)
        b.fromArray(p, 3 * j)
        c.fromArray(p, 3 * k)
        if (
          Math.min(a.z, b.z, c.z) > max.z ||
          Math.max(a.z, b.z, c.z) < min.z ||
          Math.min(a.x, b.x, c.x) > max.x ||
          Math.max(a.x, b.x, c.x) < min.x ||
          Math.min(a.y, b.y, c.y) > max.y ||
          Math.max(a.y, b.y, c.y) < min.y
        )
          return
        // Conservative advancement. The plane through the nearest point
        // separates the entire triangle from the sphere. Advance to that
        // plane, then refine if the closest feature changed along the way.
        let t = 0
        for (let step = 0; step < 16; step++) {
          center.copy(start).addScaledVector(travel, t)
          face.closestPointToPoint(center, point)
          const d = normal.subVectors(center, point).length()
          if (d > 1e-10) normal.multiplyScalar(1 / d)
          else {
            face.getNormal(normal)
            if (!normal.lengthSq()) return
            if (normal.dot(travel) > 0) normal.negate()
          }
          const approach = -normal.dot(travel)
          if (d <= r + 1e-6) {
            if (t === 0 && d >= r - 1e-6 && approach <= 0) return
            if (t === limit && r - d <= overlap) return
            limit = t
            overlap = r - d
            result = {
              cloth,
              fraction: t,
              point: point.toArray(),
              normal: normal.toArray(),
              center: center.copy(point).addScaledVector(normal, r).toArray(),
            }
            return
          }
          if (approach <= 0) return
          t += (d - r) / approach
          if (t > limit) return
        }
      })
    }
    return result
  }

  /** Track a collider each frame. Return undefined while it is inactive.
   * The returned function unregisters the source and its contact handler. */
  track(source: Binding['source'], notify?: Binding['notify']) {
    const binding: Binding = { source, notify }
    this.bindings.add(binding)
    return () => this.bindings.delete(binding)
  }

  trackWalker(walker: Walker, notify?: Binding['notify']) {
    return this.track(
      () => ({
        center: [walker.x, walker.y + walker.height * 0.5, walker.z],
        radius: walker.radius,
        height: walker.height,
      }),
      notify,
    )
  }

  trackActor(actor: Actor, notify?: Binding['notify']) {
    return this.track(() => {
      const { min, max } = actor.bounds
      if (!actor.parent || !actor.visible || actor.bounds.isEmpty()) return
      return { min: min.toArray(), max: max.toArray() }
    }, notify)
  }

  /** Reset the simulation and forget previous collider positions, e.g.
   * after a teleport. Registrations and live wind/gravity are retained. */
  clear() {
    for (const cloth of this.items) cloth.reset()
    for (const binding of this.bindings) binding.previous = binding.next = binding.contact = undefined
    this.remainder = 0
  }

  /** @internal Release registered sources, including held game objects. */
  dispose() {
    this.items.clear()
    this.bindings.clear()
    this.remainder = 0
  }

  advance(seconds: number) {
    if (!this.items.size || !Number.isFinite(seconds) || seconds <= 0) return
    this.remainder += Math.min(0.125, seconds)
    const ticks = Math.floor((this.remainder + 1e-10) / step)
    if (!ticks) return
    this.remainder -= ticks * step
    for (const binding of this.bindings) {
      const raw = binding.source()
      binding.next = raw ? shape(raw) : undefined
      binding.previous ??= binding.next
      binding.contact = undefined
    }
    for (let i = 0; i < ticks; i++)
      for (const cloth of this.items) cloth.tick(this.bindings, i / ticks, (i + 1) / ticks)
    for (const binding of this.bindings) {
      binding.previous = binding.next
      if (binding.contact) binding.notify?.(binding.contact)
    }
  }
}
