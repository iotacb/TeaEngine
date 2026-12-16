import type { Material, World } from './world'
import type { V2, V3 } from './types'
import { add, clamp, cross, dot, length, mul, norm, random, sub, xyz } from './math'

export interface TileOptions {
  /** Lower left corner and two perpendicular span vectors, as for World.panel. */
  p: V3
  u: V3
  v: V3
  count: V2
  face: Material
  grout: Material
  core?: Material
  /** Joint width, glaze thickness and corner bevel in metres. */
  joint?: number
  depth?: number
  radius?: number
  damage?: number
  seed?: number
}
/** Glazed ceramic with actual recessed grout and seeded corner losses.
 * A chart on each centre keeps the lightmap compact. The narrow bevels
 * take the probe field. Use one slab collider for the whole wall or floor. */
export function tilePanel(w: World, options: TileOptions) {
  const {
    p,
    u,
    v,
    count: [nx, ny],
    face,
    grout,
    core = grout,
    joint = 0.005,
    depth = 0.009,
    radius = 0.003,
    damage = 0.12,
    seed = 12,
  } = options
  const dx = length(u) / nx,
    dy = length(v) / ny,
    X = norm(u),
    Y = norm(v),
    Z = norm(cross(X, Y))
  const a = (dx - joint) / 2,
    b = (dy - joint) / 2
  if (
    ![...p, ...u, ...v, nx, ny, joint, depth, radius, damage, seed].every(Number.isFinite) ||
    Math.abs(dot(X, Y)) > 1e-5 ||
    nx < 1 ||
    ny < 1 ||
    nx * ny > 65536 ||
    !Number.isInteger(nx) ||
    !Number.isInteger(ny) ||
    radius <= 0 ||
    depth < radius ||
    joint <= 0 ||
    damage < 0 ||
    damage > 1 ||
    Math.min(a, b) < 4 * radius
  )
    throw Error('Invalid ceramic panel dimensions')
  const rng = random(seed)
  w.panel({ ...grout, density: 0 }, sub(p, mul(Z, depth)), u, v)
  const edge = { ...face, density: 0, keepShape: true },
    raw = { ...core, density: 0, keepShape: true }
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const center = xyz(p, X, (i + 0.5) * dx, Y, (j + 0.5) * dy, Z, 0)
      const bevel = radius * (0.75 + 0.23 * rng())
      const chip = rng() < damage ? Math.floor(rng(0, 4)) : -1
      const cut = Math.min(a, b) * rng(0.085, 0.29)
      const corner = (k: number, t: number): V3 => {
        const d = t === 1 ? bevel : 0
        return xyz(
          center,
          X,
          (k === 0 || k === 3 ? -1 : 1) * (a - d),
          Y,
          (k < 2 ? -1 : 1) * (b - d),
          Z,
          t === 1 ? 0 : t === 0 ? -bevel : -depth,
        )
      }
      const corners = [0, 1, 2, 3]
      const top = corners.map(k => corner(k, 1))
      const outer = corners.map(k => corner(k, 0))
      const back = corners.map(k => corner(k, -1))
      if (chip < 0) w.panel(face, top[0], sub(top[1], top[0]), sub(top[3], top[0]))
      // Split a chipped corner into two vertices in each ring. The exposed
      // ceramic core slopes back towards the undamaged lower lip.
      const ring = (q: V3[], d: number) =>
        q.flatMap((here, k) => {
          if (k !== chip) return [here]
          return [3, 1].map(side => add(here, mul(norm(sub(q[(k + side) % 4], here)), d * (side === 3 ? 0.71 : 1))))
        })
      const front = ring(top, cut),
        lip = ring(outer, cut * 0.72),
        bottom = ring(back, cut * 0.49)
      for (let k = 0; k < front.length; k++) {
        const h = (k + 1) % front.length
        w.face(k === chip ? raw : edge, [lip[k], lip[h], front[h], front[k]])
        if (depth > bevel) w.face(raw, [bottom[k], bottom[h], lip[h], lip[k]])
        if (chip >= 0) w.face(edge, [center, front[k], front[h]])
      }
    }
}
export interface ReliefPatch {
  p: V3
  u: V3
  v: V3
  /** Vertex cells per edge. A patch belongs on a nearby hero surface. */
  cells: V2
  /** Metres above the starting plane at each normalized grid coordinate. */
  sample: (x: number, y: number) => number
  /** Match the height and color tiling. */
  repeat?: V2
}
/** A real mesh for broken edges, fabric folds and grazing-light silhouettes.
 * No generated collider. The hand-authored footprint can stay smooth. */
export function reliefPatch(
  w: World,
  mat: Material,
  { p, u, v, cells: [a, b], sample, repeat = [1, 1] }: ReliefPatch,
) {
  const N = norm(cross(u, v))
  if (
    ![...p, ...u, ...v, ...repeat].every(Number.isFinite) ||
    length(N) < 0.99 ||
    a < 1 ||
    b < 1 ||
    a * b > 262144 ||
    !Number.isInteger(a) ||
    !Number.isInteger(b)
  )
    throw Error('Invalid relief patch')
  const heights = Float32Array.from({ length: (a + 1) * (b + 1) }, (_, i) =>
    sample((i % (a + 1)) / a, Math.floor(i / (a + 1)) / b),
  )
  if (!heights.every(Number.isFinite)) throw Error('Invalid displacement value')
  const h = (i: number, j: number) => heights[clamp(i, 0, a) + clamp(j, 0, b) * (a + 1)]
  const at = (i: number, j: number): V3 => xyz(p, u, i / a, v, j / b, N, h(i, j))
  const ij = (s: number, t: number) => [Math.round(s * a), Math.round(t * b)] as const
  w.grid(
    mat,
    a,
    b,
    (s, t) => at(...ij(s, t)),
    (s, t) => {
      const [i, j] = ij(s, t)
      const du = sub(at(Math.min(i + 1, a), j), at(Math.max(i - 1, 0), j))
      const dv = sub(at(i, Math.min(j + 1, b)), at(i, Math.max(j - 1, 0)))
      return norm(cross(du, dv))
    },
    repeat,
  )
}
