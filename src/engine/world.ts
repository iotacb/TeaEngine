/**
 * Offline model builder. A face is a polygon in local coordinates. Its winding
 * sets the illumination hemisphere. Rectangular patches can own a light chart.
 */
import type { V3, V2, AABB, Collider, Region, WorldSettings } from './types'
import { Kind } from './types'
import type { SurfaceFinish } from './finish'
import { add, sub, mul, dot, cross, length, norm, mix, xyz, X, Y, Z, rgb, TAU, clamp } from './math'

/** Tiling counts, or a custom texture projection in the surface's local space. */
export type SurfaceUV = V2 | ((u: number, v: number, p: V3) => V2)
export interface Material {
  layer: number
  tint: V3
  rough: number
  metal: number
  wet: number
  /** Optional physical surface model and named runtime controls. */
  finish?: SurfaceFinish
  fx: number
  kind: number
  /** Physical width and height occupied by one UV repeat. */
  scale: V2
  rect?: [number, number, number, number]
  /** Approximate average linear albedo of the underlying texture for GI. */
  albedo: V3
  /** Texels per metre, or 0 to use the probe field. */
  density: number
  /** Stand a flat print off its backing in metres, keeping UVs and lighting on the backing. */
  printLift?: number
  /** Include this surface in the path tracer. */
  trace: boolean
  /** Override short-range casting. Cutouts use their polygon silhouette. */
  castContact?: boolean
  /** Pin these vertices when compiling the reduced mesh, e.g. for fitted layers. */
  keepShape?: boolean
}
export function material(
  layer: number,
  color = 0xffffff,
  size: number | V2 = 1,
  options: Partial<Material> = {},
): Material {
  return {
    layer,
    tint: rgb(color),
    scale: typeof size === 'number' ? [size, size] : size,
    rough: 0.8,
    metal: 0,
    wet: 0,
    fx: 0,
    kind: Kind.solid,
    albedo: [0.55, 0.55, 0.55],
    density: 0,
    trace: true,
    ...options,
  }
}
export const tint = (mat: Material, color: number): Material => ({ ...mat, tint: rgb(color) })
export const shade = (mat: Material, s: number): Material => ({
  ...mat,
  tint: mul(mat.tint, s).map(x => clamp(x)) as V3,
})
export interface Chart {
  p: V3
  u: V3
  v: V3
  nx: number
  ny: number
  x: number
  y: number
}
export interface Face {
  p: V3[]
  n: V3 | V3[]
  uv: V2[]
  mat: Material
  chart?: Chart
  detail: number
  spaces: number
  model?: string
}
type Frame = { p: V3; x: V3; y: V3; z: V3 }
const zero: V3 = [0, 0, 0]
const root: Frame = { p: zero, x: X, y: Y, z: Z }
const apply = (f: Frame, v: V3, point = true) => xyz(point ? f.p : zero, f.x, v[0], f.y, v[1], f.z, v[2])
const basis = (direction: V3, up: V3) => {
  const z = norm(direction)
  if (Math.abs(dot(z, up)) > 0.993) up = Math.abs(z[2]) < 0.95 ? Z : X
  const x = norm(cross(up, z))
  return { x, y: cross(z, x), z }
}
export class World {
  readonly faces: Face[] = []
  readonly charts: Chart[] = []
  readonly colliders: Collider[] = []
  readonly regions: Region[] = []
  private frame = root
  private detail = 0
  private spaces = 0
  private modelName?: string
  private models = new Set<string>()
  readonly config: WorldSettings
  constructor(config: WorldSettings) {
    this.config = config
    for (const light of [config, ...Object.values(config.skies ?? {})]) {
      light.sun.direction = norm(light.sun.direction)
    }
  }
  point(p: V3) {
    return this.frame === root ? p : apply(this.frame, p)
  }
  vector(v: V3) {
    return this.frame === root ? v : apply(this.frame, v, false)
  }
  /** Child frame. Axes form an orthonormal, right-handed basis. */
  axes(p: V3, x: V3, y: V3, z: V3, fn: () => void) {
    const f = this.frame
    this.frame = { p: this.point(p), x: this.vector(x), y: this.vector(y), z: this.vector(z) }
    try {
      fn()
    } finally {
      this.frame = f
    }
  }
  at(p: V3, yaw: number, fn: () => void, pitch = 0, roll = 0) {
    const c = Math.cos(yaw),
      s = Math.sin(yaw),
      a = Math.cos(pitch),
      b = Math.sin(pitch),
      d = Math.cos(roll),
      e = Math.sin(roll)
    const x: V3 = [c, 0, -s],
      y: V3 = [s * b, a, c * b],
      z: V3 = [a * s, -b, c * a]
    this.axes(p, add(mul(x, d), mul(y, e)), add(mul(x, -e), mul(y, d)), z, fn)
  }
  /** Small objects can be distance culled without changing the level or collision mesh. */
  lod(detail: number, fn: () => void) {
    const before = this.detail
    this.detail = detail
    try {
      fn()
    } finally {
      this.detail = before
    }
  }
  /** A zero mask is shared. These tags affect culling, never sunlight or physics. */
  space(mask: number, fn: () => void) {
    const previous = this.spaces
    this.spaces = mask
    try {
      fn()
    } finally {
      this.spaces = previous
    }
  }
  /** A reusable, movable mesh defined at the origin. Its lighting comes
   * from the volume and direct lights. Only static geometry enters the bake. */
  model(name: string, fn: () => void) {
    if (this.modelName || this.models.has(name) || !/^[a-zA-Z0-9_-]+$/.test(name))
      throw Error('Use a unique, simple model name')
    const before = this.frame,
      count = this.faces.length
    this.modelName = name
    this.frame = root
    try {
      fn()
      if (this.faces.length === count) throw Error('Empty model ' + name)
      this.models.add(name)
    } finally {
      this.frame = before
      this.modelName = undefined
    }
  }
  zone(name: string, bounds: AABB) {
    this.regions.push({ name, bounds })
  }
  collider(center: V3, size: V3) {
    if (this.modelName) throw Error('Use static colliders outside model definitions')
    const p = this.point(center)
    const { x, y, z } = this.frame
    const h = size.map(
      (_, i) => 0.5 * (Math.abs(x[i]) * size[0] + Math.abs(y[i]) * size[1] + Math.abs(z[i]) * size[2]),
    ) as V3
    if (Math.abs(x[0] * x[2]) > 1e-8) {
      // Preserve yaw for thin fences and rotated props. Pitch and roll
      // contribute their projected widths to the upright footprint.
      const axis = norm([x[0], 0, x[2]])
      const extent = (v: V3) =>
        0.5 * (Math.abs(dot(x, v)) * size[0] + Math.abs(dot(y, v)) * size[1] + Math.abs(dot(z, v)) * size[2])
      const a = extent(axis),
        b = extent([-axis[2], 0, axis[0]])
      h[0] = Math.abs(axis[0]) * a + Math.abs(axis[2]) * b
      h[2] = Math.abs(axis[2]) * a + Math.abs(axis[0]) * b
      this.colliders.push([...sub(p, h), ...add(p, h), axis[0], axis[2], a, b])
    } else this.colliders.push([...sub(p, h), ...add(p, h)])
  }
  face(mat: Material, points: V3[], uv?: V2[], normals?: V3[], rect = false) {
    if (points.length < 3 || (uv && uv.length !== points.length) || (normals && normals.length !== points.length))
      throw Error('A face needs three or more matching positions, UVs and normals')
    // Cone tips and sphere poles collapse a quad edge to one vertex.
    // Keep the remaining triangle and its matching corner attributes.
    for (let i = points.length - 1; i >= 0; i--) {
      const a = points[i],
        b = points[(i + 1) % points.length]
      if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 1e-8) {
        if (points.length === 3) return
        points = points.filter((_, k) => k !== i)
        uv = uv?.filter((_, k) => k !== i)
        normals = normals?.filter((_, k) => k !== i)
        rect = false
      }
    }
    const p = this.frame === root ? points : points.map(q => this.point(q))
    const u = sub(p[1], p[0]),
      v = sub(p[p.length - 1], p[0])
    let n: V3 | V3[] = norm(cross(u, v))
    if (!dot(n, n)) return
    // Keep the illumination chart on the backing, even on a raised panel.
    const lift = mat.printLift ?? 0
    if (
      lift !== 0 &&
      (!Number.isFinite(lift) || lift < 0 || !rect || normals || mat.trace || !mat.rect || mat.castContact)
    )
      throw Error('printLift requires a positive distance and a flat, non-casting print')
    const offset = lift ? mul(n, lift) : undefined
    const vertices = offset ? p.map(point => add(point, offset)) : p
    const lu = length(u),
      lv = length(v)
    let chart: Chart | undefined
    if (!this.modelName && rect && mat.density > 0 && lu * lv > 0.052 && Math.min(lu, lv) > 0.045) {
      chart = {
        p: p[0],
        u,
        v,
        nx: Math.max(2, Math.ceil(lu * mat.density) + 1),
        ny: Math.max(2, Math.ceil(lv * mat.density) + 1),
        x: 0,
        y: 0,
      }
      this.charts.push(chart)
    }
    if (!uv) {
      if (mat.rect) {
        const [x, y, w, h] = mat.rect
        if (p.length > 4) throw Error('Provide explicit atlas UVs for polygons with more than four corners')
        uv = (
          [
            [x, y + h],
            [x + w, y + h],
            [x + w, y],
            [x, y],
          ] as V2[]
        ).slice(0, p.length)
      } else {
        const a = mul(u, 1 / (lu * mat.scale[0])),
          b = mul(norm(cross(n, u)), 1 / mat.scale[1])
        // Keep UVs small without changing the phase across neighbouring faces.
        const s = Math.floor(dot(a, p[0])),
          t = Math.floor(dot(b, p[0]))
        uv = p.map(q => [dot(a, q) - s, dot(b, q) - t])
      }
    }
    if (normals) {
      // At a collapsed pole one parametric tangent vanishes. Use the
      // surviving triangle's world-space normal at that corner.
      const geometric = n
      n = normals.map(q => (dot(q, q) < 1e-12 ? geometric : this.vector(q)))
    }
    this.faces.push({
      mat,
      p: vertices,
      uv,
      n,
      chart,
      detail: this.detail,
      spaces: this.spaces,
      model: this.modelName,
    })
  }
  /** Rectangle from the bottom left point, local right and local up vectors. */
  panel(mat: Material, p: V3, u: V3, v: V3, uv?: V2[]) {
    const q = add(p, u)
    this.face(mat, [p, q, add(q, v), add(p, v)], uv, undefined, true)
  }
  /** Quad oriented to face +Z in the current transform. */
  front(mat: Material, center: V3, w: number, h: number) {
    this.panel(mat, sub(center, [w / 2, h / 2, 0]), [w, 0, 0], [0, h, 0])
  }
  /** A horizontal patch facing up. */
  floor(mat: Material, center: V3, w: number, d: number) {
    this.panel(mat, add(center, [-w / 2, 0, d / 2]), [w, 0, 0], [0, 0, -d])
  }
  box(mat: Material, p: V3, size: V3, solid = false) {
    const [x, y, z] = sub(p, mul(size, 0.5)),
      [a, b, c] = size
    const dx: V3 = [a, 0, 0],
      dy: V3 = [0, b, 0],
      dz: V3 = [0, 0, c]
    this.panel(mat, [x, y, z + c], dx, dy)
    this.panel(mat, [x + a, y, z], [-a, 0, 0], dy)
    this.panel(mat, [x, y, z], dz, dy)
    this.panel(mat, [x + a, y, z + c], [0, 0, -c], dy)
    this.panel(mat, [x, y + b, z + c], dx, [0, 0, -c])
    this.panel(mat, [x, y, z], dx, dz)
    if (solid) this.collider(p, size)
  }
  /** A box with tangent-continuous rolled edges. One segment per half
   * bevel is suitable for small props. Outer dimensions and optional
   * collision match box(). Only the six flat centres can own charts. */
  bevelBox(mat: Material, p: V3, size: V3, radius: number, segments = 1, solid = false) {
    if (
      !size.every(x => Number.isFinite(x) && x > 0) ||
      !Number.isFinite(radius) ||
      radius < 0 ||
      radius * 2 > Math.min(...size)
    )
      throw Error('Bevel radius must fit inside the box')
    if (!Number.isInteger(segments) || segments < 1) throw Error('Use at least one bevel segment')
    if (radius === 0) return this.box(mat, p, size, solid)
    const half = mul(size, 0.5),
      inner = half.map(x => x - radius) as V3
    function cuts(d: number) {
      const v: number[] = []
      for (let i = 0; i <= segments; i++) v.push(d + radius * Math.tan((i * Math.PI) / (4 * segments)))
      return [...v.map(x => -x).reverse(), ...v.slice(d === 0 ? 1 : 0)]
    }
    for (let k = 0; k < 3; k++)
      for (const side of [-1, 1]) {
        const u = (k + 1) % 3,
          v = (k + 2) % 3
        const xs = cuts(inner[u]),
          ys = cuts(inner[v])
        const points: V3[] = [],
          normals: V3[] = [],
          uv: V2[] = []
        for (let b = 0; b < ys.length; b++)
          for (let a = 0; a < xs.length; a++) {
            const raw: V3 = [0, 0, 0]
            raw[k] = half[k] * side
            raw[u] = xs[a] * side
            raw[v] = ys[b]
            const core = raw.map((value, i) => clamp(value, -inner[i], inner[i])) as V3
            const n = norm(sub(raw, core))
            const point = add(core, mul(n, radius))
            points.push(add(p, point))
            normals.push(n)
            const x = point[u] * side + half[u],
              y = half[v] - point[v]
            if (mat.rect) {
              const [l, t, w, h] = mat.rect
              uv.push([l + (w * x) / size[u], t + (h * y) / size[v]])
            } else uv.push([x / mat.scale[0], y / mat.scale[1]])
            if (a && b) {
              const i = points.length - 1,
                ids = [i - xs.length - 1, i - xs.length, i, i - 1]
              this.face(
                mat,
                ids.map(j => points[j]),
                ids.map(j => uv[j]),
                ids.map(j => normals[j]),
                a === segments + 1 && b === segments + 1 && inner[u] > 0 && inner[v] > 0,
              )
            }
          }
      }
    if (solid) this.collider(p, size)
  }

  /** Map the complete texture rectangle to a circular face. */
  disc(mat: Material, p: V3, axis: V3, radius: number, sides = 20, up: V3 = Y) {
    if (!(Number.isFinite(radius) && radius > 0 && length(axis) > 0 && Number.isInteger(sides) && sides >= 3))
      throw Error('Invalid disc dimensions')
    const { x, y } = basis(axis, up)
    const [l, t, w, h] = mat.rect ?? [0, 0, (radius * 2) / mat.scale[0], (radius * 2) / mat.scale[1]]
    const center: V2 = [l + w / 2, t + h / 2]
    let prev = add(p, mul(x, radius)),
      uv: V2 = [l + w, t + h / 2]
    for (let i = 1; i <= sides; i++) {
      const a = (i * TAU) / sides,
        c = Math.cos(a),
        s = Math.sin(a)
      const next = add(add(p, mul(x, c * radius)), mul(y, s * radius))
      const q: V2 = [center[0] + c * w * 0.5, center[1] - s * h * 0.5]
      this.face(mat, [p, prev, next], [center, uv, q])
      prev = next
      uv = q
    }
  }

  /** Revolve a bottom-to-top [height, radius] profile about local +Y.
   * Each band is smooth along its circumference. Set caps=false to put a
   * different finish on the ends with disc(). Atlas seams face away (-Z). */
  lathe(mat: Material, p: V3, profile: V2[], sides = 16, caps = true) {
    if (
      !Number.isInteger(sides) ||
      sides < 3 ||
      profile.length < 2 ||
      profile.some(
        ([y, r], i) => !Number.isFinite(y) || !Number.isFinite(r) || r < 0 || (i > 0 && y <= profile[i - 1][0]),
      )
    )
      throw Error('Use increasing heights and nonnegative radii')
    const [y0, r0] = profile[0],
      [y1, r1] = profile[profile.length - 1]
    const [l, t, w, h] = mat.rect ?? [
      0,
      0,
      (Math.max(...profile.map(p => p[1])) * TAU) / mat.scale[0],
      (y1 - y0) / mat.scale[1],
    ]
    for (let row = 1; row < profile.length; row++) {
      const [a, r] = profile[row - 1],
        [b, s] = profile[row]
      const va = t + (h * (y1 - a)) / (y1 - y0),
        vb = t + (h * (y1 - b)) / (y1 - y0)
      const slope = (r - s) / (b - a)
      const edge = (u: number) => {
        const angle = (u - 0.5) * TAU,
          x = Math.sin(angle),
          z = Math.cos(angle)
        return {
          lo: add(p, [x * r, a, z * r]),
          hi: add(p, [x * s, b, z * s]),
          n: norm([x, slope, z]),
          u: l + w * u,
        }
      }
      let left = edge(0)
      for (let i = 1; i <= sides; i++) {
        const right = edge(i / sides)
        this.face(
          mat,
          [left.lo, right.lo, right.hi, left.hi],
          [
            [left.u, va],
            [right.u, va],
            [right.u, vb],
            [left.u, vb],
          ],
          [left.n, right.n, right.n, left.n],
        )
        left = right
      }
    }
    if (caps && r0 > 0) this.disc(mat, add(p, [0, y0, 0]), [0, -1, 0], r0, sides, X)
    if (caps && r1 > 0) this.disc(mat, add(p, [0, y1, 0]), Y, r1, sides, [-1, 0, 0])
  }
  beam(mat: Material, p: V3, q: V3, w: number, h = w, up: V3 = Y) {
    const delta = sub(q, p),
      f = basis(delta, up)
    if (length(delta) < 1e-5) return
    this.axes(mix(p, q, 0.5), f.x, f.y, f.z, () => this.box(mat, zero, [w, h, length(delta)]))
  }
  /** Generalised frustum. The first radius is at p. */
  rod(mat: Material, p: V3, q: V3, r: number, sides = 8, r2 = r, caps = true) {
    const d = sub(q, p),
      l = length(d)
    if (l < 1e-5) return
    const { x, y, z } = basis(d, Y)
    const f = (t: number) => add(mul(x, Math.cos(t)), mul(y, Math.sin(t)))
    let dir = x,
      a = add(p, mul(dir, r)),
      b = add(q, mul(dir, r2))
    const m = mul(z, (r - r2) / l)
    const w = (TAU * (r + r2) * 0.5) / (sides * mat.scale[0]),
      h = l / mat.scale[1]
    for (let i = 1; i <= sides; i++) {
      const nd = f((i * TAU) / sides),
        c = add(p, mul(nd, r)),
        e = add(q, mul(nd, r2))
      const n = norm(add(dir, m)),
        nn = norm(add(nd, m))
      this.face(
        mat,
        [a, c, e, b],
        [
          [(i - 1) * w, 0],
          [i * w, 0],
          [i * w, h],
          [(i - 1) * w, h],
        ],
        [n, nn, nn, n],
      )
      if (caps) {
        this.face(mat, [p, c, a])
        this.face(mat, [q, b, e])
      }
      dir = nd
      a = c
      b = e
    }
  }
  /** A continuous rail with shared miter rings. Parallel transport avoids twisting at bends. */
  tube(mat: Material, path: V3[], radius: number, sides = 6, loop = false) {
    let last: V3[] = [],
      prev: V3[] = [],
      offset = 0,
      u: V3 | undefined
    const len = path.length
    for (let i = 0; i < len + (loop ? 1 : 0); i++) {
      const p = path[i % len],
        before = path[i ? i - 1 : loop ? len - 1 : 0],
        after = path[loop ? (i + 1) % len : Math.min(len - 1, i + 1)]
      const dir = norm(add(norm(sub(p, before)), norm(sub(after, p))))
      if (!u || Math.abs(dot(u, dir)) > 0.99) u = basis(dir, Y).x
      else u = norm(sub(u, mul(dir, dot(u, dir))))
      const v = cross(dir, u),
        ring: V3[] = [],
        ns: V3[] = []
      const a = offset
      if (i) offset += length(sub(p, before)) / mat.scale[1]
      for (let j = 0; j < sides; j++) {
        const angle = (j * TAU) / sides,
          n = add(mul(u, Math.cos(angle)), mul(v, Math.sin(angle)))
        ring.push(add(p, mul(n, radius)))
        ns.push(n)
      }
      if (i)
        for (let j = 0; j < sides; j++) {
          const k = (j + 1) % sides,
            s = (TAU * radius) / (sides * mat.scale[0])
          this.face(
            mat,
            [last[j], last[k], ring[k], ring[j]],
            [
              [s * j, a],
              [s * (j + 1), a],
              [s * (j + 1), offset],
              [s * j, offset],
            ],
            [prev[j], prev[k], ns[k], ns[j]],
          )
        }
      last = ring
      prev = ns
    }
  }
  ring(mat: Material, p: V3, axis: V3, radius: number, thickness: number, segments = 24, sides = 7) {
    const { x, y } = basis(axis, Y)
    this.tube(
      mat,
      Array.from({ length: segments }, (_, i) =>
        add(
          p,
          add(mul(x, radius * Math.cos((i * TAU) / segments)), mul(y, radius * Math.sin((i * TAU) / segments))),
        ),
      ),
      thickness,
      sides,
      true,
    )
  }
  /** Parametric surface with optional analytic normals. */
  grid(
    mat: Material,
    cols: number,
    rows: number,
    point: (u: number, v: number) => V3,
    normal?: (u: number, v: number) => V3,
    mapping: SurfaceUV = [1, 1],
  ) {
    const vs: V3[] = [],
      ns: V3[] = [],
      uv: V2[] = []
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const u = i / cols,
          v = j / rows
        const p = point(u, v)
        vs.push(p)
        uv.push(typeof mapping === 'function' ? mapping(u, v, p) : [u * mapping[0], v * mapping[1]])
        if (normal) ns.push(normal(u, v))
        if (i && j) {
          const k = vs.length - 1,
            id = [k - 2 - cols, k - 1 - cols, k, k - 1]
          this.face(
            mat,
            id.map(h => vs[h]),
            id.map(h => uv[h]),
            normal ? id.map(h => ns[h]) : undefined,
          )
        }
      }
  }
  /** Finite difference normals for sculpted surfaces, including outside edges. */
  drape(
    mat: Material,
    cols: number,
    rows: number,
    point: (u: number, v: number) => V3,
    mapping: SurfaceUV = [1, 1],
  ) {
    const du = 0.33 / cols,
      dv = 0.33 / rows
    this.grid(
      mat,
      cols,
      rows,
      point,
      (u, v) => {
        const x = sub(point(Math.min(1, u + du), v), point(Math.max(0, u - du), v))
        const y = sub(point(u, Math.min(1, v + dv)), point(u, Math.max(0, v - dv)))
        return norm(cross(x, y))
      },
      mapping,
    )
  }
  ellipsoid(mat: Material, p: V3, r: V3, cols = 10, rows = 7) {
    const d = (u: number, v: number): V3 => {
      const a = TAU * u,
        t = (v - 0.5) * Math.PI
      return [Math.sin(a) * Math.cos(t), Math.sin(t), Math.cos(a) * Math.cos(t)]
    }
    this.grid(
      mat,
      cols,
      rows,
      (u, v) => add(p, d(u, v).map((x, i) => x * r[i]) as V3),
      (u, v) => norm(d(u, v).map((x, i) => x / r[i]) as V3),
      [(TAU * r[0]) / mat.scale[0], (Math.PI * r[1]) / mat.scale[1]],
    )
  }
}
