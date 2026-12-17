import { WaterSpray } from './water-spray'
import type { WaterSurface } from './water-surface'
import type { WetFloor } from './wetness'

/** One run along the lip of a finite pool. The GPU follows the very
 * same boundary samples and static elevations as the overflow test. */
interface RimPoint {
  i: number
  j: number
  x: number
  z: number
  nx: number
  nz: number
  ground: number
  linked: boolean
}

export class WaterRim {
  readonly points: RimPoint[] = []
  reach = 0
  get active() {
    return this.reach > 0
  }
  private credit = 0

  constructor(
    body: WaterSurface,
    readonly floor: WetFloor,
  ) {
    const { columns, rows, minX, minZ, dx, dz } = body
    const edge = (nx: number, nz: number) => {
      let linked = false
      for (let k = 0; k < (nx ? rows : columns); k++) {
        const i = nx ? (nx > 0 ? columns - 1 : 0) : k
        const j = nz ? (nz > 0 ? rows - 1 : 0) : k
        const x = minX + i * dx,
          z = minZ + j * dz
        const y = floor.elevationAt(x + nx * floor.dx * 0.5, z + nz * floor.dz * 0.5)
        if (y === undefined || !body.contains(x, z)) {
          linked = false
          continue
        }
        this.points.push({ i, j, x, z, nx, nz, ground: y, linked })
        linked = true
      }
    }
    edge(-1, 0)
    edge(1, 0)
    edge(0, -1)
    edge(0, 1)
  }

  clear() {
    this.credit = 0
    this.reach = 0
  }

  advance(body: WaterSurface, dt: number) {
    this.reach = 0
    for (const point of this.points) {
      const { i, j, x, z, nx, nz, ground } = point
      const lip = Math.max(ground, body.restLevel)
      const p = 4 * (j * body.columns + i)
      if (body.restLevel + body.cells[p] + body.swell <= lip) continue
      const head = (body.heightAt(x, z) ?? lip) - lip
      if (head <= 0) continue
      // Include the furthest curl of the strip in the visible bounds.
      this.reach = Math.max(this.reach, 1.9 * head)
      const speed = Math.sqrt(2 * 9.81 * head)
      const flow = head * speed * (nx ? body.dz : body.dx) * dt
      // The grid reflects the bulk wave. Only its thin surface wash
      // feeds the independent millimetre film on the adjoining floor.
      const reach = 1.65 * head
      this.floor.pour(x + reach * nx, z + reach * nz, flow * 12)
      this.credit += 76 * flow
      if (this.credit >= 1) {
        this.credit %= 1
        const spray = (body.spray ??= new WaterSpray())
        spray.overflow(body.time, x, lip + head, z, nx, nz, speed)
      }
    }
  }
}
