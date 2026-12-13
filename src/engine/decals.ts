import type { Face, World } from './world'
import type { V2, V3 } from './types'
import { add, cross, dot, mix, mul, sub } from './math'
import { Kind } from './types'

type Corner = { p: V3; uv: V2 }
const epsilon = 1e-7

function area(p: V3[], n: V3) {
  let a = 0
  for (let i = 2; i < p.length; i++) a += dot(n, cross(sub(p[i - 1], p[0]), sub(p[i], p[0])))
  return a * 0.5
}

// Half-plane split in the original print plane. Both pieces share the
// interpolated atlas coordinate at a cut, even across a step in the wall.
function split(poly: Corner[], edge: V3, axis: V3) {
  const inside: Corner[] = [],
    outside: Corner[] = []
  let a = poly[poly.length - 1]
  let s = dot(axis, sub(a.p, edge))
  for (const b of poly) {
    const t = dot(axis, sub(b.p, edge))
    if ((s > epsilon && t < -epsilon) || (s < -epsilon && t > epsilon)) {
      const k = s / (s - t)
      const cut: Corner = {
        p: mix(a.p, b.p, k),
        uv: [a.uv[0] + k * (b.uv[0] - a.uv[0]), a.uv[1] + k * (b.uv[1] - a.uv[1])],
      }
      inside.push(cut)
      outside.push(cut)
    }
    if (t >= -epsilon) inside.push(b)
    if (t <= epsilon) outside.push(b)
    a = b
    s = t
  }
  return { inside, outside }
}

export interface DecalProjection {
  /** Select flat, convex prints without a light chart. */
  select: (face: Face) => boolean
  /** Which parallel, convex surfaces may receive the print. Defaults to solid geometry. */
  receive?: (surface: Face, print: Face) => boolean
  /** How far to project behind the authoring plane, in metres. */
  depth?: number
  /** Small separation to survive vertex quantization. */
  gap?: number | ((print: Face) => number)
}

/** Attach marks to static surfaces once at cook time. A raised panel wins
 * over the wall behind it. Unsupported portions (e.g. doors) are removed.
 * Returns the supported fraction of each print, in authoring order. */
export function fitDecals(world: World, options: DecalProjection) {
  const { select, receive, gap = 0.002, depth = 0.08 } = options
  if (!(depth > 0 && Number.isFinite(depth))) throw Error('Invalid decal projection depth')
  const prints = new Set(world.faces.filter(select))
  if (!prints.size) return []
  const surfaces = world.faces.filter(
    f => !f.model && !prints.has(f) && typeof f.n[0] === 'number' && (receive || f.mat.kind === Kind.solid),
  )
  const coverage: number[] = []
  const replacements = new Map<Face, Face[]>()
  for (const print of prints) {
    const bias = typeof gap === 'function' ? gap(print) : gap
    if (!Number.isFinite(bias) || bias < 0) throw Error('Invalid decal gap')
    if (print.model || print.chart || Array.isArray(print.n[0]))
      throw Error('A decal needs a static flat uncharted face')
    const n = print.n as V3
    const d = dot(n, print.p[0])
    const candidates: { host: Face; distance: number }[] = []
    for (const host of surfaces) {
      if (dot(n, host.n as V3) < 1 - 1e-8) continue
      const distance = d - dot(n, host.p[0])
      if (distance < -epsilon || distance > depth || (receive && !receive(host, print))) continue
      candidates.push({ host, distance })
    }
    candidates.sort((a, b) => a.distance - b.distance)
    let unpainted = [print.p.map((p, i) => ({ p, uv: print.uv[i] }))]
    const pieces: Face[] = []
    let covered = 0
    for (const { host, distance } of candidates) {
      const remaining: Corner[][] = []
      const edges = host.p.map((p, i) => cross(n, sub(host.p[(i + 1) % host.p.length], p)))
      for (const part of unpainted) {
        let poly = part
        const missed: Corner[][] = []
        for (let i = 0; i < edges.length && poly.length >= 3; i++) {
          const { inside, outside } = split(poly, host.p[i], edges[i])
          if (outside.length >= 3) missed.push(outside)
          poly = inside
        }
        const size = area(
          poly.map(c => c.p),
          n,
        )
        if (size < 1e-6) {
          remaining.push(part)
          continue
        }
        covered += size
        remaining.push(...missed)
        const offset = mul(n, bias - distance)
        pieces.push({
          ...print,
          p: poly.map(c => add(c.p, offset)),
          uv: poly.map(c => c.uv),
          detail: Math.max(host.detail, print.detail),
          spaces: host.spaces,
        })
      }
      unpainted = remaining
      if (!unpainted.length) break
    }
    if (!pieces.length) throw Error('No support behind decal at ' + print.p[0].map(x => x.toFixed(3)).join(', '))
    coverage.push(covered / area(print.p, n))
    replacements.set(print, pieces)
  }
  // Apply back to front so the non-decal faces keep their authoring order.
  for (let i = world.faces.length - 1; i >= 0; i--) {
    const pieces = replacements.get(world.faces[i])
    if (pieces) world.faces.splice(i, 1, ...pieces)
  }
  return coverage
}
