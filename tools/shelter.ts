import type { World } from '../src/engine/world'
import { Kind, type V3 } from '../src/engine/types'
import { clamp } from '../src/engine/math'

/** Rasterize the highest solid surface at every horizontal location. Glass
 * stops drops, decals and leaf cards do not. This preserves holes in roofs
 * which a building-sized collision box cannot describe. */
export function rasterShelter(world: World) {
  const { origin, size, spacing } = world.config.grid
  const dx = spacing * size[0],
    dz = spacing * size[2]
  const step = Math.max(0.045, Math.max(dx, dz) / 1280)
  const width = Math.ceil(dx / step),
    height = Math.ceil(dz / step)
  const xmin = origin[0] - spacing * 0.5,
    zmin = origin[2] - spacing * 0.5
  const row = width / dx,
    col = height / dz
  const field = new Float32Array(width * height).fill(-Infinity)
  let floor = origin[1] - spacing,
    top = origin[1] + spacing * size[1]
  function triangle(a: V3, b: V3, c: V3) {
    const ax = (a[0] - xmin) * row - 0.5,
      az = (a[2] - zmin) * col - 0.5
    const ux = (b[0] - a[0]) * row,
      uz = (b[2] - a[2]) * col,
      vx = (c[0] - a[0]) * row,
      vz = (c[2] - a[2]) * col
    const det = ux * vz - uz * vx
    if (Math.abs(det) < 1e-8) return
    const x0 = Math.max(0, Math.ceil(ax + Math.min(0, ux, vx) - 1e-6)),
      x1 = Math.min(width - 1, Math.floor(ax + Math.max(0, ux, vx) + 1e-6))
    const z0 = Math.max(0, Math.ceil(az + Math.min(0, uz, vz) - 1e-6)),
      z1 = Math.min(height - 1, Math.floor(az + Math.max(0, uz, vz) + 1e-6))
    if (x1 < x0 || z1 < z0) return
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const s = ((x - ax) * vz - (z - az) * vx) / det,
          t = ((z - az) * ux - (x - ax) * uz) / det
        if (s < -1e-6 || t < -1e-6 || s + t > 1.000001) continue
        const y = a[1] + s * (b[1] - a[1]) + t * (c[1] - a[1])
        const cell = x + width * z
        if (field[cell] < y) {
          field[cell] = y
          if (y < floor) floor = y - 1
          if (y > top) top = y + 1
        }
      }
    }
  }
  for (const f of world.faces) {
    if (f.model || f.mat.kind === Kind.cutout || f.mat.kind === Kind.decal) continue
    for (let i = 2; i < f.p.length; i++) triangle(f.p[0], f.p[i - 1], f.p[i])
  }
  // Two normalized bytes per column. Zero denotes open air.
  const bytes = Buffer.alloc(field.length * 2)
  for (let i = 0; i < field.length; i++)
    if (field[i] !== -Infinity)
      bytes.writeUInt16LE(Math.round(clamp((field[i] - floor) / (top - floor)) * 65535), i * 2)
  return { bytes, width, height, floor, span: top - floor }
}
