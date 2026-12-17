import { writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { deflateRawSync } from 'node:zlib'
import { MeshoptEncoder } from 'meshoptimizer/encoder'
import { MeshoptSimplifier } from 'meshoptimizer/simplifier'
import type { Chart, World, Face } from '../src/engine/world'
import { add, clamp, sub, cross, length, dot, norm, mul } from '../src/engine/math'
import { FX } from '../src/engine/types'
import { checkedFinish, maxFinishes, type SurfaceFinish } from '../src/engine/finish'
import { validateClock } from '../src/engine/clock'
import { rasterShelter } from './shelter'
import {
  Kind,
  stride,
  type WorldData,
  type Daylight,
  type Chunk,
  type V3,
  type V2,
  type AABB,
  type TextureLibrary,
  type Quantization,
} from '../src/engine/types'

/** One bilinear guard texel on all four sides. Downsampling the light atlas
 * would mix independent faces, so it has no hardware-generated mip chain. */
export function packCharts(charts: Chart[]) {
  charts.sort((a, b) => b.ny - a.ny || b.nx - a.nx)
  for (let size = 128; size <= 4096; size *= 2) {
    let x = 0,
      y = 0,
      h = 0
    for (const c of charts) {
      if (x + c.nx + 2 > size) {
        y += h
        x = h = 0
      }
      if (c.nx + 2 > size || y + c.ny + 2 > size) {
        y = size + 1
        break
      }
      c.x = x + 1
      c.y = y + 1
      x += c.nx + 2
      h = Math.max(h, c.ny + 2)
    }
    if (y + h <= size) return size
  }
  throw Error('Lightmap overflow. Lower chart densities or split the world.')
}

const q = (x: number) => Math.round(255 * clamp(x))
/** Cut dense spatial cells into smaller leaves. Join faces at packed
 * vertex positions first. A tube can cross a split plane without trading
 * half of its rings for a different LOD. Large structural pieces and model
 * templates already occupy their own ranges. */
function partition(faces: Face[], encoding: Quantization, limit = 440): Face[][] {
  if (faces.length <= limit || faces[0].model || faces[0].mat.kind === Kind.glass) return [faces]
  // Integer coordinates span at most 16 bits per axis. The complete key
  // fits in a JS integer without rounding.
  const owner = new Map<number, number>()
  const parents = faces.map((_, i) => i)
  const find = (i: number) => {
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]]
      i = parents[i]
    }
    return i
  }
  const { origin, units } = encoding
  for (let i = 0; i < faces.length; i++) {
    for (const p of faces[i].p) {
      let point = 0
      for (let j = 0; j < 3; j++) point = point * 65536 + Math.round((p[j] - origin[j]) * units[j]) + 32768
      const prior = owner.get(point)
      if (prior === undefined) owner.set(point, i)
      else parents[find(i)] = find(prior)
    }
  }
  type Piece = { faces: Face[]; lo: V3; hi: V3 }
  const pieces = new Map<number, Piece>()
  for (let i = 0; i < faces.length; i++) {
    const root = find(i),
      f = faces[i]
    let part = pieces.get(root)
    if (!part) {
      part = { faces: [], lo: [...f.p[0]], hi: [...f.p[0]] }
      pieces.set(root, part)
    }
    part.faces.push(f)
    for (const p of f.p)
      for (let j = 0; j < 3; j++) {
        part.lo[j] = Math.min(part.lo[j], p[j])
        part.hi[j] = Math.max(part.hi[j], p[j])
      }
  }
  function split(src: Piece[], count: number): Face[][] {
    if (count <= limit || src.length === 1) return [src.flatMap(p => p.faces)]
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity]
    for (const p of src)
      for (let j = 0; j < 3; j++) {
        const c = (p.lo[j] + p.hi[j]) * 0.5
        min[j] = Math.min(min[j], c)
        max[j] = Math.max(max[j], c)
      }
    const ext = max.map((n, j) => n - min[j])
    const axis = ext.indexOf(Math.max(...ext))
    if (ext[axis] < 1.6) return [src.flatMap(p => p.faces)]
    const mid = max[axis] + min[axis]
    const left: Piece[] = [],
      right: Piece[] = []
    let n = 0
    for (const p of src) {
      if (p.lo[axis] + p.hi[axis] < mid) {
        left.push(p)
        n += p.faces.length
      } else right.push(p)
    }
    return [...split(left, n), ...split(right, count - n)]
  }
  return split([...pieces.values()], faces.length)
}
function group(faces: Face[], encoding: Quantization) {
  const groups = new Map<string, Face[]>()
  for (const f of faces) {
    const kind = f.mat.kind,
      cell = f.detail ? 8 : 11
    // Keep walls, floor plates and other broad surfaces from inflating the
    // bounding box of an entire cell of small objects.
    const p = f.p[0],
      q = f.p[2]
    const long = Math.max(Math.abs(p[0] - q[0]), Math.abs(p[2] - q[2])) > cell * 0.94
    const x = (p[0] + q[0]) * 0.5,
      z = (p[2] + q[2]) * 0.5
    const key = f.model
      ? 'model/' + f.model + '/' + kind
      : [
          f.spaces,
          kind,
          f.detail,
          long ? 'spanning' : Math.floor(x / cell),
          long ? '' : Math.floor((z + 5) / cell),
        ].join('/')
    let g = groups.get(key)
    if (!g) {
      g = []
      groups.set(key, g)
    }
    g.push(f)
  }
  return Array.from(groups.values())
    .sort((a, b) => a[0].mat.kind - b[0].mat.kind || a[0].spaces - b[0].spaces || a[0].detail - b[0].detail)
    .flatMap(g => partition(g, encoding))
}
/** Choose a scale for each axis and preserve exact integer UV repeats where
 * possible. Small rooms retain sub-mm precision, large scenes do not overflow. */
export function quantization(world: World): Quantization {
  const min: V3 = [Infinity, Infinity, Infinity],
    max: V3 = [-Infinity, -Infinity, -Infinity],
    span: V2 = [1, 1]
  if (!world.faces.length) throw Error('The world contains no geometry')
  for (const f of world.faces)
    for (let i = 0; i < f.p.length; i++) {
      for (let k = 0; k < 3; k++) {
        const n = f.p[i][k]
        if (!Number.isFinite(n)) throw Error('Invalid vertex position')
        min[k] = Math.min(min[k], n)
        max[k] = Math.max(max[k], n)
      }
      for (let k = 0; k < 2; k++) {
        const n = Math.abs(f.uv[i][k])
        if (!Number.isFinite(n)) throw Error('Invalid texture coordinates')
        span[k] = Math.max(span[k], n)
      }
    }
  const scale = (x: number) => (x < 32760 ? Math.floor(32760 / Math.max(1, x)) : 32760 / x)
  return {
    origin: min.map((n, k) => (n + max[k]) * 0.5) as V3,
    units: min.map((n, k) => scale((max[k] - n) * 0.5)) as V3,
    texels: span.map(scale) as V2,
  }
}
/** Paint, grit and paper lie on larger receivers. Reuse those chart
 * coordinates, including when a decal is rotated, so local light and
 * contact shadows continue across its silhouette at no shader cost. */
export function projectDecals(charts: Chart[]) {
  const planes = charts.map(c => {
    const n = norm(cross(c.u, c.v)),
      d = dot(n, c.p)
    const u = mul(c.u, 1 / dot(c.u, c.u)),
      v = mul(c.v, 1 / dot(c.v, c.v))
    return { c, n, d, u, v, du: dot(c.p, u), dv: dot(c.p, v) }
  })
  return (face: Face): V2[] | undefined => {
    if (face.model || face.chart || Array.isArray(face.n[0])) return
    const { kind, rect, fx } = face.mat
    if (kind !== Kind.decal && !(kind === Kind.solid && (rect || fx === FX.floor || fx === FX.pool))) return
    // A solid plaque has a backing that shadows the surface *behind* it.
    // Only borrow a wall chart for prints applied directly to its face.
    const reach = kind === Kind.solid && rect ? 0.012 : 0.075
    let best = reach,
      uv: V2[] | undefined
    for (const { c, n, d, u, v, du, dv } of planes) {
      if (dot(n, face.n as V3) < 0.975) continue
      const gap = dot(n, face.p[0]) - d
      if (gap < -0.002 || gap > best) continue
      const fit = face.p.every(p => {
        const offset = dot(n, p) - d
        if (offset < -0.002 || offset > reach) return false
        const x = dot(p, u) - du,
          y = dot(p, v) - dv
        return x >= -0.002 && x <= 1.002 && y >= -0.002 && y <= 1.002
      })
      if (!fit) continue
      uv = face.p.map(p => [
        c.x + clamp(dot(p, u) - du) * (c.nx - 1) + 0.5,
        c.y + clamp(dot(p, v) - dv) * (c.ny - 1) + 0.5,
      ])
      best = gap
    }
    return uv
  }
}
function vertex(
  data: Buffer,
  o: number,
  f: Face,
  i: number,
  atlas: number,
  encoding: Quantization,
  finish: number,
  projected?: V2,
) {
  const n = Array.isArray(f.n[0]) ? (f.n[i] as V3) : (f.n as V3)
  const p = f.p[i],
    m = f.mat,
    c = f.chart
  for (let j = 0; j < 3; j++) {
    data.writeInt16LE(Math.round((p[j] - encoding.origin[j]) * encoding.units[j]), o + j * 2)
    data.writeInt8(Math.round(clamp(n[j], -1, 1) * 127), o + 16 + j)
    data[o + 20 + j] = q(m.tint[j])
  }
  for (let j = 0; j < 2; j++) {
    data.writeInt16LE(Math.round(f.uv[i][j] * encoding.texels[j]), o + 8 + j * 2)
    const lm = c
      ? (j ? c.y + (i >= 2 ? c.ny - 1 : 0) : c.x + (i === 1 || i === 2 ? c.nx - 1 : 0)) + 0.5
      : (projected?.[j] ?? 0)
    data.writeUInt16LE(Math.round((65535 * lm) / atlas), o + 12 + j * 2)
  }
  // This word was zero-filled in v3. Row zero preserves the legacy shader.
  data.writeUInt16LE(finish, o + 6)
  data[o + 23] = m.layer
  data[o + 24] = q(m.rough)
  data[o + 25] = q(m.metal)
  data[o + 26] = q(m.wet)
  data[o + 27] = m.fx
}
export function bakeInput(world: World, atlas: number, overlays?: ReadonlySet<Face>) {
  const { sun, grid } = world.config
  const header = [
    ...sun.direction,
    ...sun.energy,
    ...sun.sky,
    ...grid.origin,
    grid.spacing,
    ...grid.size,
    atlas,
    world.charts.length,
    0,
  ]
  const capacity = world.faces.reduce((sum, f) => sum + 12 * (f.p.length - 2), 0)
  const data = new Float32Array(header.length + world.charts.length * 13 + capacity)
  data.set(header)
  let k = header.length,
    tris = 0
  for (const c of world.charts) {
    data.set([...c.p, ...c.u, ...c.v, c.nx, c.ny, c.x, c.y], k)
    k += 13
  }
  for (const f of world.faces) {
    const { p, mat: m } = f
    if (f.model) continue
    if (overlays) {
      // A printed mark that receives a chart must not obscure that chart.
      const opaque = m.kind === Kind.solid && (m.trace || !m.rect)
      if (overlays.has(f) || !(m.castContact ?? opaque)) continue
    } else if (m.kind !== Kind.solid || !m.trace) continue
    for (let i = 2; i < p.length; i++) {
      const a = p[0],
        b = p[i - 1],
        c = p[i]
      if (length(cross(sub(b, a), sub(c, a))) < (overlays ? 0.0000005 : 0.00015)) continue
      data.set(a, k)
      data.set(b, k + 3)
      data.set(c, k + 6)
      if (!overlays)
        for (let j = 0; j < 3; j++) data[k + 9 + j] = clamp(m.albedo[j] * Math.pow(m.tint[j], 2.2), 0.012, 0.88)
      tris++
      k += 12
    }
  }
  data[header.length - 1] = tris
  if (overlays) {
    // Colour and solar angle don't affect the contact signature.
    data.fill(0, 0, 9)
    return data.subarray(0, k)
  }
  return bakeLighting(data.subarray(0, k), world.config)
}
/** The geometry stream and chart slots are identical for every time of day.
 * Only the solar header and optional area-light tail are different. */
export function bakeLighting(bake: Float32Array, { sun, lamps = [] }: Daylight) {
  const n = 19 + 13 * bake[17] + 12 * bake[18]
  const data = new Float32Array(n + (lamps.length ? 1 + 8 * lamps.length : 0))
  data.set(bake.subarray(0, n))
  if (lamps.length) {
    data[n] = lamps.length
    for (const [i, lamp] of lamps.entries())
      data.set([...lamp.position, ...lamp.color, lamp.range, lamp.radius ?? 0.08], n + 1 + 8 * i)
  }
  data.set([...sun.direction, ...sun.energy, ...sun.sky])
  return data
}
/** A second index stream reuses the full mesh's vertex storage. Preserve
 * every lightmapped patch and every cutout. Reject triangle collapses that
 * would interpolate between two materials. No runtime mesh simplification. */
function reducedStream(
  chunks: Chunk[],
  indices: Uint32Array,
  positions: Float32Array,
  protectedVertices: Uint8Array,
  keepTriangles: Uint8Array,
  data: Buffer,
) {
  let offset = indices.length / 2
  const attr = new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4)
  for (const chunk of chunks) {
    const src = indices.subarray(chunk.start, chunk.start + chunk.length)
    chunk.reducedStart = offset
    let out = src
    const reduce = !chunk.model && chunk.kind === Kind.solid && chunk.length > 72
    if (reduce) {
      // Pruning can drop a whole small component even when every vertex is
      // locked. Copy structural triangles verbatim and simplify the rest.
      const keep = keepTriangles.subarray(chunk.start / 3, (chunk.start + chunk.length) / 3)
      if (keep.includes(1)) {
        const fixed = src.filter((_, i) => keep[Math.floor(i / 3)] === 1)
        indices.set(fixed, offset)
        offset += fixed.length
        out = src.filter((_, i) => !keep[Math.floor(i / 3)])
      }
    }
    if (reduce && out.length > 72) {
      const simple = MeshoptSimplifier.simplifyWithAttributes(
        out,
        positions,
        3,
        new Float32Array(0),
        0,
        [],
        protectedVertices,
        Math.floor((out.length * 0.27) / 3) * 3,
        0.02,
        ['Sparse', 'Prune', 'ErrorAbsolute', 'Permissive'],
      )[0]
      let valid = true
      for (let i = 0; i < simple.length && valid; i += 3) {
        const a = simple[i] * (stride / 4),
          b = simple[i + 1] * (stride / 4),
          c = simple[i + 2] * (stride / 4)
        if (attr[a + 1] >>> 16 !== attr[b + 1] >>> 16 || attr[a + 1] >>> 16 !== attr[c + 1] >>> 16) valid = false
        for (const k of [5, 6])
          if (attr[a + k] !== attr[b + k] || attr[a + k] !== attr[c + k]) {
            valid = false
            break
          }
      }
      if (valid) out = simple
    }
    indices.set(out, offset)
    offset += out.length
    chunk.reducedLength = offset - chunk.reducedStart
  }
  return offset
}
/** Validate at compile time. Limits here match WebGL 2 minimum dimensions
 * and the fixed number of shader samplers available on mobile devices. */
export function validateWorld(world: World, library: TextureLibrary) {
  inspectWorld(world, library)
}
function inspectWorld(world: World, library: TextureLibrary) {
  for (const key of ['directional', 'hybrid'] as const) {
    const value = world.config[key]
    if (value !== undefined && typeof value !== 'boolean') throw Error('Use a boolean for ' + key)
  }
  const contactRadius = world.config.contactRadius
  if (contactRadius !== undefined && (!Number.isFinite(contactRadius) || contactRadius <= 0 || contactRadius > 4))
    throw Error('Use a contact radius between zero and four metres')
  const count = library.files.length
  if (
    count < 1 ||
    count > 256 ||
    library.relief.length > 128 ||
    library.relief.some(i => !Number.isInteger(i) || i < 0 || i >= count)
  )
    throw Error('Invalid texture library')
  if (new Set(library.relief).size !== library.relief.length)
    throw Error('Duplicate relief layer in texture library')
  const masks = library.masks ?? []
  if (
    masks.length + library.relief.length > 256 ||
    new Set(masks).size !== masks.length ||
    masks.some(i => !Number.isInteger(i) || i < 0 || i >= count)
  )
    throw Error('Invalid surface mask layers')
  const validBox = (a: AABB) =>
    a.length === 6 && a.every(Number.isFinite) && a[0] <= a[3] && a[1] <= a[4] && a[2] <= a[5]
  const dust = world.config.dustVolumes ?? []
  if (dust.length > 8 || dust.some(b => !validBox(b) || b[0] === b[3] || b[1] === b[4] || b[2] === b[5]))
    throw Error('Use up to eight nonempty dust volumes')
  for (const box of world.colliders) {
    if (!validBox(box.slice(0, 6) as AABB)) throw Error('Invalid collision bounds')
    if (box.length === 6) continue
    const [, , , , , , x, z, a, b] = box
    if (
      box.length !== 10 ||
      !box.every(Number.isFinite) ||
      a < 0 ||
      b < 0 ||
      Math.abs(x * x + z * z - 1) > 1e-5 ||
      Math.abs(box[3] - box[0] - 2 * (Math.abs(x) * a + Math.abs(z) * b)) > 1e-4 ||
      Math.abs(box[5] - box[2] - 2 * (Math.abs(z) * a + Math.abs(x) * b)) > 1e-4
    )
      throw Error('Invalid rotated collision bounds')
  }
  for (const { name, bounds } of world.regions)
    if (!validBox(bounds)) throw Error('Invalid region bounds for ' + name)
  const materials = new Set<Face['mat']>()
  const finishes: SurfaceFinish[] = []
  const rows = new Map<Face['mat'], number>()
  const byValue = new Map<string, number>(),
    names = new Set<string>()
  for (const { mat, detail } of world.faces) {
    if (!Number.isFinite(detail) || detail < 0) throw Error('Invalid level of detail')
    if (materials.has(mat)) continue
    materials.add(mat)
    if (mat.finish || masks.includes(mat.layer)) {
      const finish = checkedFinish(mat.finish ?? {})
      const key = JSON.stringify(finish)
      let row = byValue.get(key)
      if (!row) {
        if (finishes.length >= maxFinishes) throw Error('Too many surface finishes')
        if (finish.name) {
          if (names.has(finish.name)) throw Error('Conflicting settings for finish ' + finish.name)
          names.add(finish.name)
        }
        row = finishes.push(finish)
        byValue.set(key, row)
      }
      rows.set(mat, row)
    }
    if (!Number.isInteger(mat.layer) || mat.layer < 0 || mat.layer >= count)
      throw Error('Missing layer ' + mat.layer)
    if (
      ![mat.metal, mat.wet, mat.rough, ...mat.albedo, ...mat.tint].every(Number.isFinite) ||
      !mat.scale.every(s => Number.isFinite(s) && s > 0) ||
      !Number.isFinite(mat.density) ||
      mat.density < 0 ||
      !Number.isInteger(mat.kind) ||
      mat.kind < Kind.solid ||
      mat.kind > Kind.decal ||
      !Number.isInteger(mat.fx) ||
      mat.fx < 0 ||
      mat.fx > 255
    )
      throw Error('Invalid material on layer ' + mat.layer)
  }
  validateClock(world.config)
  const { mirrors, lights, grid, skies, reflections = [], visibility } = world.config
  if (mirrors.length > 2 || lights.length > 8 || reflections.length > 3)
    throw Error('Maximum of 2 horizontal mirrors, 3 reflection volumes and 8 local lights per scene')
  if (
    !grid.size.every((v, i) => Number.isInteger(v) && v >= 1 && v <= (i === 1 ? 42 : 256)) ||
    !Number.isFinite(grid.spacing) ||
    grid.spacing <= 0
  )
    throw Error('Invalid probe grid. Maximum dimensions are 256 × 42 × 256.')
  for (const key of Object.keys(skies ?? {})) {
    if (key === 'default' || !/^[a-z][a-z0-9_-]*$/.test(key)) throw Error('Invalid sky name ' + key)
  }
  for (const { shadow, sun, horizon, skyColor, fog, lamps = [] } of [world.config, ...Object.values(skies ?? {})]) {
    if (lamps.length > 64) throw Error('At most 64 baked lamps per sky')
    for (const { position, color, radius = 0.08, range } of lamps) {
      if (
        ![...position, ...color, range, radius].every(Number.isFinite) ||
        color.some(c => c < 0) ||
        range <= 0 ||
        radius < 0 ||
        radius >= range
      )
        throw Error('Invalid baked lamp')
    }
    if (!(shadow.width > 0 && shadow.height > 0) || Math.abs(length(sun.direction) - 1) > 0.0001)
      throw Error('Expected positive shadow extent and a sun direction')
    const values = [
      ...shadow.target,
      shadow.width,
      shadow.height,
      ...sun.direction,
      ...sun.energy,
      ...sun.sky,
      ...grid.origin,
      ...skyColor,
      ...fog,
      ...(horizon ?? []),
      ...mirrors,
    ]
    if (!values.every(Number.isFinite)) throw Error('Invalid lighting value')
  }
  for (const light of lights) {
    if (![...light.position, ...light.color, light.range].every(Number.isFinite) || light.range <= 0)
      throw Error('Invalid point light')
  }
  for (const { position, bounds } of reflections) {
    if (!validBox(bounds) || !position.every((v, i) => v > bounds[i] && v < bounds[i + 3]))
      throw Error('Reflection capture must sit inside its box')
  }
  if (visibility) {
    const bits = new Set(visibility.spaces.map(s => s.mask))
    if (
      bits.size !== visibility.spaces.length ||
      [...bits].some(n => !Number.isInteger(n) || n <= 0 || n > 0x40000000 || n & (n - 1))
    )
      throw Error('Every space needs a unique positive bit')
    for (const space of visibility.spaces)
      if (!space.bounds.length || !space.bounds.every(validBox)) throw Error('Invalid space bounds')
    const mask = visibility.spaces.reduce((bits, s) => bits | s.mask, 0)
    if (
      world.faces.some(
        f => !Number.isInteger(f.spaces) || f.spaces < 0 || f.spaces > 0x7fffffff || f.spaces & ~mask,
      )
    )
      throw Error('Geometry references an unknown space')
    for (const { a, b, bounds } of visibility.portals) {
      if (a === b || !bits.has(a) || !bits.has(b)) throw Error('Portal must connect two different spaces')
      if (!validBox(bounds)) throw Error('Invalid portal bounds')
    }
  }
  return { finishes, rows }
}
export async function pack(world: World, name: string, library: TextureLibrary) {
  if (!/^[a-z0-9_-]+$/i.test(name)) throw Error('Expected a simple level identifier')
  const { finishes, rows } = inspectWorld(world, library)
  const contactRadius = world.config.contactRadius
  await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready])
  const encoding = quantization(world)
  const atlas = packCharts(world.charts)
  const project = projectDecals(world.charts)
  const chunks: Chunk[] = []
  const receivers: WorldData['receivers'] = []
  for (const f of world.faces)
    if (!f.model && f.mat.wet > 0 && f.p.every(p => Math.abs(p[1] - f.p[0][1]) < 0.001)) {
      const plane = world.config.mirrors.findIndex(y => Math.abs(y - f.p[0][1]) < 0.027)
      if (plane < 0) continue
      const xs = f.p.map(p => p[0]),
        zs = f.p.map(p => p[2]),
        y = f.p[0][1]
      receivers.push({
        plane,
        spaces: f.spaces,
        fx: f.mat.fx,
        wet: f.mat.wet,
        finish: rows.get(f.mat),
        bounds: [Math.min(...xs), y - 0.02, Math.min(...zs), Math.max(...xs), y + 0.02, Math.max(...zs)],
      })
    }
  const total = world.faces.reduce((t, f) => t + f.p.length, 0)
  const data = Buffer.alloc(total * stride)
  // Contact samples use exactly the same ordering as the final GPU vertex
  // stream. Zero weight skips lightmapped, transparent and animated pieces.
  const sites = contactRadius ? new Float32Array(2 + 7 * total) : undefined
  const overlays = new Set<Face>()
  const capacity = world.faces.reduce((sum, f) => sum + 3 * (f.p.length - 2), 0)
  const index = new Uint32Array(capacity * 2)
  const keepTriangles = new Uint8Array(capacity / 3)
  const positions = new Float32Array(total * 3),
    locked = new Uint8Array(total)
  let count = 0,
    t = 0
  for (const faces of group(world.faces, encoding)) {
    const bounds: AABB = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity],
      start = t
    const unique = new Map<string, number>(),
      seams = new Map<string, number>()
    const first = count
    for (const f of faces) {
      // Long, narrow structural members must stay in the silhouette even
      // when their thickness falls below the simplification error.
      const fixed = !!f.chart || f.mat.keepShape || (!Array.isArray(f.n[0]) && length(sub(f.p[0], f.p[2])) > 0.74)
      const vs = []
      const projected = project(f)
      if (sites && projected) overlays.add(f)
      for (let i = 0; i < f.p.length; i++) {
        const o = count * stride
        vertex(data, o, f, i, atlas, encoding, rows.get(f.mat) ?? 0, projected?.[i])
        const key = data.toString('latin1', o, o + stride)
        let id = unique.get(key)
        if (id === undefined) {
          unique.set(key, (id = count++))
          positions.set(f.p[i], id * 3)
          if (sites && !f.chart && !projected && !f.model && f.mat.kind === Kind.solid) {
            const normal = Array.isArray(f.n[0]) ? (f.n[i] as V3) : (f.n as V3)
            const o = 2 + 7 * id
            const a = sub(f.p[(i + 1) % f.p.length], f.p[i]),
              b = sub(f.p[(i + f.p.length - 1) % f.p.length], f.p[i])
            const shift = add(a, b)
            // A corner on the floor needs its sample just inside the face.
            const inset = mul(shift, Math.min(0.075, 0.004 / Math.max(0.00001, length(shift))))
            sites.set(add(f.p[i], inset), o)
            sites.set(normal, o + 3)
            // Bound the influence of a dark corner on a long planar span.
            sites[o + 6] = Math.min(1, 0.52 / Math.max(0.01, length(a), length(b)))
          }
          locked[id] = fixed ? 1 : 0
          // Quantized XYZ can coincide on the boundary of different
          // materials. Mark these before permissive edge collapses so a
          // single crossed seam cannot invalidate an entire coarse chunk.
          const point = key.slice(0, 6),
            prior = seams.get(point)
          if (prior === undefined) seams.set(point, id)
          else if (
            prior >= 0 &&
            (data.readBigUInt64LE(prior * stride + 20) !== data.readBigUInt64LE(o + 20) ||
              data.readUInt16LE(prior * stride + 6) !== data.readUInt16LE(o + 6))
          )
            seams.set(point, -1)
          for (let j = 0; j < 3; j++) {
            bounds[j] = Math.min(bounds[j], f.p[i][j])
            bounds[j + 3] = Math.max(bounds[j + 3], f.p[i][j])
          }
        }
        if (fixed) locked[id] = 1
        vs.push(id)
      }
      for (let i = 2; i < vs.length; i++) {
        if (f.mat.keepShape) keepTriangles[t / 3] = 1
        index[t++] = vs[0]
        index[t++] = vs[i - 1]
        index[t++] = vs[i]
      }
    }
    for (let i = first; i < count; i++) {
      if (!locked[i] && seams.get(data.toString('latin1', i * stride, i * stride + 6)) === -1) locked[i] = 2
    }
    chunks.push({
      bounds,
      start,
      length: t - start,
      reducedStart: 0,
      reducedLength: 0,
      kind: faces[0].mat.kind,
      detail: faces[0].detail,
      spaces: faces[0].spaces,
      model: faces[0].model,
    })
  }
  const v = MeshoptEncoder.encodeVertexBuffer(data.subarray(0, count * stride), count, stride)
  const both = reducedStream(
    chunks,
    index,
    positions.subarray(0, count * 3),
    locked.subarray(0, count),
    keepTriangles,
    data,
  )
  const ix = MeshoptEncoder.encodeIndexBuffer(new Uint8Array(index.buffer, 0, both * 4), both, 4)
  const bake = bakeInput(world, atlas)
  const transport = createHash('sha256').update(bake).digest('hex')
  const stream = Buffer.concat([v, ix])
  const compressed = deflateRawSync(stream, { level: 9 })
  const mesh = compressed.length < stream.length ? compressed : stream
  const meshKey = createHash('sha256').update(mesh).digest('hex').slice(0, 16)
  const meta: WorldData = {
    version: 3,
    transport,
    meshKey,
    encoding,
    config: world.config,
    colliders: world.colliders,
    regions: world.regions,
    chunks,
    receivers,
    finishes: finishes.length ? finishes : undefined,
    vertices: count,
    indices: both,
    vertexBytes: v.length,
    atlas,
    library,
    format: mesh === compressed ? 'meshopt-deflate' : 'meshopt',
    meshBytes: stream.length,
  }
  mkdirSync('.work', { recursive: true })
  mkdirSync('public/' + name, { recursive: true })
  if (sites && contactRadius) {
    const base = bakeInput(world, atlas, overlays)
    sites.set([count, contactRadius])
    const stream = Buffer.concat([
      Buffer.from(base.buffer, 0, base.byteLength),
      Buffer.from(sites.buffer, 0, (2 + 7 * count) * 4),
    ])
    meta.contactKey = createHash('sha256').update(stream).digest('hex')
    writeFileSync('.work/' + name + '.contact.scene', stream)
  }
  const { bytes, ...cover } = rasterShelter(world)
  const key = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
  meta.shelter = { ...cover, key }
  writeFileSync(
    'public/' + name + '/rain.tea',
    deflateRawSync(Buffer.concat([Buffer.from(key, 'hex'), bytes]), { level: 9 }),
  )
  const scene = Buffer.from(bake.buffer, bake.byteOffset, bake.byteLength)
  writeFileSync('.work/' + name + '.scene', scene)
  for (const [id, sky] of Object.entries(world.config.skies ?? {})) {
    const input = bakeLighting(bake, sky)
    const keys = (meta.skyTransports ??= {})
    keys[id] = createHash('sha256').update(input).digest('hex')
    writeFileSync('.work/' + name + '.' + id + '.scene', input)
  }
  writeFileSync('public/' + name + '/world.tea', mesh)
  writeFileSync(
    'public/' + name + '/world.json',
    JSON.stringify(meta, (_k, x) => (typeof x === 'number' ? Math.round(x * 1e6) / 1e6 : x)),
  )
  console.log(name, {
    vertices: count,
    triangles: t / 3,
    reduced: (both - t) / 3,
    draws: chunks.length,
    kib: Math.round(mesh.length / 1024),
    colliders: world.colliders.length,
    atlas,
    charts: world.charts.length,
    texels: world.charts.reduce((a, c) => a + c.nx * c.ny, 0),
    giTriangles: bake[18],
  })
}
