import { Kind, type AABB } from './types'
import type { Content } from './load'

// Keep the GPU contact mask and CPU collisions on the same samples.
type TerrainGrid = { heights: Float32Array; nx: number; nz: number; x0: number; z0: number; spacing: number }
export const terrainGrids = new WeakMap<(x: number, z: number) => number, TerrainGrid>()

/** Rasterize the highest solid triangle in a region. Use a separate region
 * underneath a roof. Movable models, glass and decals are excluded. */
export function waterTerrain(content: Pick<Content, 'world' | 'pieces'>, bounds: AABB, spacing = 0.045) {
  const [x0, y0, z0, x1, y1, z1] = bounds
  const nx = Math.ceil((x1 - x0) / spacing) + 1,
    nz = Math.ceil((z1 - z0) / spacing) + 1
  if (!bounds.every(Number.isFinite) || !(spacing > 0) || !(nx > 1 && nz > 1 && y1 > y0) || Math.max(nx, nz) > 2048)
    throw RangeError('Invalid water terrain bounds or spacing')
  const h = new Float32Array(nx * nz).fill(y0)
  const { origin, units } = content.world.encoding
  const x = (n: number) => (n / units[0] + origin[0] - x0) / spacing
  const y = (n: number) => n / units[1] + origin[1]
  const z = (n: number) => (n / units[2] + origin[2] - z0) / spacing
  for (const { part, geometry } of content.pieces) {
    const b = part.bounds
    if (
      part.model ||
      part.kind !== Kind.solid ||
      b[3] < x0 ||
      b[0] > x1 ||
      b[5] < z0 ||
      b[2] > z1 ||
      b[4] < y0 ||
      b[1] > y1
    )
      continue
    const ids = geometry.index!.array,
      pos = geometry.getAttribute('position').array
    for (let k = part.start; k < part.start + part.length; k += 3) {
      const a = ids[k] * 3,
        b = ids[k + 1] * 3,
        c = ids[k + 2] * 3
      const ax = x(pos[a]),
        bx = x(pos[b]),
        cx = x(pos[c])
      const az = z(pos[a + 2]),
        bz = z(pos[b + 2]),
        cz = z(pos[c + 2])
      const minI = Math.max(0, Math.ceil(Math.min(ax, bx, cx))),
        maxI = Math.min(nx - 1, Math.floor(Math.max(ax, bx, cx)))
      const minJ = Math.max(0, Math.ceil(Math.min(az, bz, cz))),
        maxJ = Math.min(nz - 1, Math.floor(Math.max(az, bz, cz)))
      if (minI > maxI || minJ > maxJ) continue
      const ux = bx - ax,
        uz = bz - az,
        vx = cx - ax,
        vz = cz - az
      const det = ux * vz - uz * vx
      if (Math.abs(det) < 1e-10) continue
      const ay = y(pos[a + 1]),
        uy = y(pos[b + 1]) - ay,
        vy = y(pos[c + 1]) - ay
      for (let j = minJ; j <= maxJ; j++)
        for (let i = minI; i <= maxI; i++) {
          const u = ((i - ax) * vz - (j - az) * vx) / det,
            v = (ux * (j - az) - uz * (i - ax)) / det
          if (u < -1e-6 || v < -1e-6 || u + v > 1.000001) continue
          const height = ay + uy * u + vy * v
          if (height <= y1 && height > h[j * nx + i]) h[j * nx + i] = height
        }
    }
  }
  const bed = (x: number, z: number) => {
    const u = (x - x0) / spacing,
      v = (z - z0) / spacing
    const i = Math.floor(u),
      j = Math.floor(v)
    if (i < 0 || j < 0 || i >= nx - 1 || j >= nz - 1) return y0
    const p = j * nx + i,
      a = u - i,
      b = v - j
    return (h[p] * (1 - a) + h[p + 1] * a) * (1 - b) + (h[p + nx] * (1 - a) + h[p + nx + 1] * a) * b
  }
  terrainGrids.set(bed, { heights: h, nx, nz, x0, z0, spacing })
  return bed
}
