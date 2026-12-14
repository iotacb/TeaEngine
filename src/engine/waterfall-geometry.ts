import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
} from 'three'
import { sprayCount, type WaterfallSimulation } from './waterfall'

// Dual surface nets. Reconstruct the air/water boundary of a 3D density
// field. Every sign-changing grid edge owns one quad between four cells.
const edges = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7]
const limit = 65536
// Draw a thin transition beyond the dense stream, including the
// intermittent water on the far side of a rock that splits the flow.
const boundary = 0.7
const dynamic = (data: Float32Array | Uint16Array, size: number) =>
  new BufferAttribute(data, size).setUsage(DynamicDrawUsage)
function changed(attr: BufferAttribute, count: number) {
  attr.clearUpdateRanges()
  if (count) {
    attr.addUpdateRange(0, count * attr.itemSize)
    attr.needsUpdate = true
  }
}

/** Unit quad shared by spindrift, mist and ballistic droplets. */
export function sprayGeometry() {
  const geometry = new InstancedBufferGeometry()
  geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
  )
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  geometry.instanceCount = 0
  return geometry
}

export class WaterfallGeometry extends BufferGeometry {
  private readonly density: Float32Array
  private readonly bubbles: Float32Array
  private readonly flux: Float32Array
  private readonly flowWidth: number
  private readonly flowSlice: number
  private readonly vertex: Uint16Array
  private readonly lo: Int32Array
  private readonly hi: Int32Array
  private readonly terrain: Float32Array
  private readonly nx: number
  private readonly ny: number
  private readonly nz: number
  private readonly points = dynamic(new Float32Array(3 * limit), 3)
  private readonly normals = dynamic(new Float32Array(3 * limit), 3)
  private readonly foam = dynamic(new Float32Array(limit * 2), 2)
  private readonly velocity = dynamic(new Float32Array(3 * limit), 3)
  private readonly ids = dynamic(new Uint16Array(18 * limit), 1)
  private generation = -1
  private sampled = 0
  readonly spray = sprayGeometry()
  private readonly droplets: InstancedBufferAttribute
  private readonly motion: InstancedBufferAttribute
  private readonly life: InstancedBufferAttribute

  constructor(readonly fall: WaterfallSimulation) {
    super()
    const b = fall.bounds,
      h = fall.spacing
    const nx = (this.nx = Math.ceil((b[3] - b[0]) / h) + 6)
    const ny = (this.ny = Math.ceil((b[4] - b[1]) / h) + 6)
    const nz = (this.nz = Math.ceil((b[5] - b[2]) / h) + 6)
    this.density = new Float32Array(nx * ny * nz)
    this.bubbles = new Float32Array(nx * ny * nz)
    // The local current varies more slowly than the surface. Transfer
    // momentum on a grid with twice the spacing of the density grid.
    this.flowWidth = Math.ceil(nx / 2) + 1
    this.flowSlice = this.flowWidth * (Math.ceil(ny / 2) + 1)
    this.flux = new Float32Array(4 * this.flowSlice * (Math.ceil(nz / 2) + 1))
    this.vertex = new Uint16Array(nx * ny * nz)
    this.lo = new Int32Array(ny * nz)
    this.hi = new Int32Array(ny * nz)
    this.terrain = new Float32Array(nx * nz)
    if (fall.bed)
      for (let k = 0; k < nz; k++)
        for (let i = 0; i < nx; i++) {
          const y = fall.bed(b[0] + (i - 3) * h, b[2] + (k - 3) * h)
          this.terrain[k * nx + i] = (y - b[1]) / h + 3
        }
    this.setAttribute('position', this.points)
    this.setAttribute('normal', this.normals)
    this.setAttribute('aFoam', this.foam)
    this.setAttribute('aVelocity', this.velocity)
    this.setIndex(this.ids)
    const instances = () =>
      new InstancedBufferAttribute(new Float32Array((sprayCount + fall.phases.length) * 3), 3).setUsage(
        DynamicDrawUsage,
      )
    this.droplets = instances()
    this.motion = instances()
    this.life = instances()
    this.spray.setAttribute('aCenter', this.droplets)
    this.spray.setAttribute('aMotion', this.motion)
    this.spray.setAttribute('aLife', this.life)
  }

  // Trilinear transfer in both directions. Each parcel contributes
  // mass and momentum. Each surface vertex reads the local mean velocity.
  private current(x: number, y: number, z: number, index: number, p?: Float32Array, mass = 0) {
    const grid = this.flux
    const a = Math.floor(x),
      b = Math.floor(y),
      c = Math.floor(z)
    let vx = 0,
      vy = 0,
      vz = 0,
      sum = 0
    for (let k = c; k <= c + 1; k++)
      for (let j = b; j <= b + 1; j++) {
        const yz = (1 - Math.abs(k - z)) * (1 - Math.abs(j - y))
        const row = k * this.flowSlice + j * this.flowWidth
        for (let i = a; i <= a + 1; i++) {
          const q = 4 * (row + i),
            f = yz * (1 - Math.abs(i - x))
          if (p) {
            const w = f * mass
            grid[q] += p[index + 3] * w
            grid[q + 1] += p[index + 4] * w
            grid[q + 2] += p[index + 5] * w
            grid[q + 3] += w
          } else {
            vx += grid[q] * f
            vy += grid[q + 1] * f
            vz += grid[q + 2] * f
            sum += grid[q + 3] * f
          }
        }
      }
    if (!p) {
      const inv = 1 / Math.max(0.0001, sum)
      this.velocity.setXYZ(index, vx * inv, vy * inv, vz * inv)
    }
  }

  private deposit(p: Float32Array, count: number, weight: number) {
    const { fall, nx, ny, nz, lo, hi, density, bubbles } = this
    const b = fall.bounds,
      h = fall.spacing
    for (let a = 0; a < 8 * count; a += 8) {
      const x = (p[a] - b[0]) / h + 3,
        y = (p[a + 1] - b[1]) / h + 3,
        z = (p[a + 2] - b[2]) / h + 3
      const cy = Math.floor(y),
        cz = Math.floor(z)
      const vx = p[a + 3],
        vy = p[a + 4],
        vz = p[a + 5]
      const speed2 = vx * vx + vy * vy + vz * vz
      this.current(x * 0.5, y * 0.5, z * 0.5, a, p, weight)
      // Extend the kernel along the trajectory so a jet can stretch
      // without joining the neighbouring stream across an air gap.
      const scale = 1 / (1.91 * 1.91)
      const stretch = (scale - 1 / (2.88 * 2.88)) / (speed2 + 1.6)
      const curve = scale - stretch * vx * vx
      const lean = (stretch * vx) / curve
      const expand = (stretch * scale) / curve
      const volume = weight * (0.96 + 0.62 * Math.min(1, speed2 * 0.36))
      for (let k = cz - 2; k <= Math.min(cz + 3, nz - 2); k++)
        for (let j = cy - 2; j <= Math.min(cy + 3, ny - 2); j++) {
          const radial = (k - z) ** 2 + (j - y) ** 2
          if (radial >= 2.88 * 2.88) continue
          // Intersect this row with the ellipsoid before touching the
          // density field. The cross section is a parabola along X.
          const along = (k - z) * vz + (j - y) * vy
          const peak = 1 - scale * radial + expand * along * along
          if (peak <= 0) continue
          const center = x + lean * along
          const half = Math.sqrt(peak / curve)
          const first = Math.ceil(center - half)
          const last = Math.min(nx - 2, Math.floor(center + half))
          if (first > last) continue
          const row = k * ny + j
          lo[row] = Math.min(lo[row], first)
          hi[row] = Math.max(hi[row], last)
          for (let i = first; i <= last; i++) {
            if (j < this.terrain[k * nx + i]) continue
            const d = peak - curve * (i - center) ** 2
            const id = row * nx + i,
              contribution = d * d * d * volume
            density[id] += contribution
            bubbles[id] += contribution * p[a + 6]
          }
        }
    }
  }

  update() {
    const { fall, nx, ny, nz, lo, hi, density, bubbles, vertex } = this
    const reset = this.generation !== fall.generation
    const previous = reset ? 0 : this.sampled
    const elapsed = fall.time - previous
    if (!reset && !elapsed) return
    this.sampled = fall.time
    this.generation = fall.generation
    let m = 0
    for (let i = 0; i < fall.spray.length; i += 8) {
      const p = fall.spray
      if (p[i + 3] <= 0) continue
      this.droplets.setXYZ(m, p[i], p[i + 1], p[i + 2])
      this.motion.setXYZ(m, p[i + 4], p[i + 5], p[i + 6])
      this.life.setXYZ(m, p[i + 3], p[i + 7], (i * 0.382) % 1)
      m++
    }
    this.setDrawRange(0, 0)
    const b = fall.bounds,
      h = fall.spacing,
      p = fall.particles
    const stride = nx * ny
    // Average density at fixed points in the stream. Individual parcels
    // can cross a cell in a frame. Their passage shouldn't punch holes
    // in the sheet. Forget the field on reset, drain or re-entry.
    const persistence = 0.14
    const keep = !previous || !fall.count || elapsed > 0.4 ? 0 : Math.exp(-elapsed / persistence)
    for (let row = 0; row < hi.length; row++) {
      let start = nx,
        end = 0
      if (hi[row])
        for (let i = lo[row]; i <= hi[row]; i++) {
          const id = row * nx + i
          const d = density[id] * keep
          if (d < 0.006) {
            density[id] = bubbles[id] = 0
          } else {
            density[id] = d
            bubbles[id] *= keep
            start = Math.min(start, i)
            end = i
          }
        }
      lo[row] = start
      hi[row] = end
    }
    if (fall.count) {
      // Apply the same time window to velocity. A lone parcel passing
      // through a thin edge must not abruptly turn the whole current.
      const flux = this.flux
      for (let i = 0; i < flux.length; i += 4) {
        if (!flux[i + 3]) continue
        const f = flux[i + 3] * keep < 0.0002 ? 0 : keep
        flux[i] *= f
        flux[i + 1] *= f
        flux[i + 2] *= f
        flux[i + 3] *= f
      }
      // Integrate the same exponential filter across any skipped samples.
      // At normal frame rates only the current state needs depositing.
      let frame: { particles: Float32Array; count: number } = fall,
        weight = 1
      for (let i = fall.history.length - 1; i >= 0; i--) {
        const snapshot = fall.history[i]
        if (snapshot.time <= previous) break
        if (snapshot.time === fall.time) continue
        const tail = Math.exp((snapshot.time - fall.time) / persistence)
        this.deposit(frame.particles, frame.count, weight - tail)
        weight = tail
        frame = snapshot
      }
      this.deposit(frame.particles, frame.count, weight - keep)
    }

    // Only separated water needs individual flecks. Rendering the dense
    // core a second time as thousands of streaks obscures its surface.
    for (let i = 0; i < fall.count; i++) {
      const a = i * 8
      const vx = p[a + 3],
        vy = p[a + 4],
        vz = p[a + 5]
      const v2 = vx * vx + vy * vy + vz * vz
      if (v2 < 1.6) continue
      const x = Math.round((p[a] - b[0]) / h) + 3,
        y = Math.round((p[a + 1] - b[1]) / h) + 3,
        z = Math.round((p[a + 2] - b[2]) / h) + 3
      const fill = density[x + nx * y + stride * z] / boundary
      if (fill >= 1.65) continue
      this.droplets.setXYZ(m, p[a], p[a + 1], p[a + 2])
      this.motion.setXYZ(m, vx, vy, vz)
      const alpha = Math.min(1, (v2 - 1.6) * 0.064, 1.65 - fill) * (0.34 + 0.66 * p[a + 6])
      this.life.setXYZ(m, alpha, -h * (0.036 + 0.15 * Math.min(fill, 1)), fall.phases[i])
      m++
    }
    changed(this.droplets, m)
    changed(this.motion, m)
    changed(this.life, m)
    this.spray.instanceCount = m
    if (!fall.count) {
      this.flux.fill(0)
      return
    }
    const corners = [0, 1, nx, nx + 1, stride, stride + 1, stride + nx, stride + nx + 1]
    const values = new Float32Array(8)
    let count = 0,
      n = 0
    const indices = this.ids.array
    function quad(id: number, u: number, v: number, flip: boolean) {
      const a = vertex[id],
        b = vertex[id - (flip ? v : u)],
        c = vertex[id - u - v],
        d = vertex[id - (flip ? u : v)]
      indices[n++] = a
      indices[n++] = b
      indices[n++] = c
      indices[n++] = a
      indices[n++] = c
      indices[n++] = d
    }
    for (let k = 0; k < nz - 1; k++)
      for (let j = 0; j < ny - 1; j++) {
        const row = k * ny + j
        const end = Math.max(hi[row], hi[row + 1], hi[row + ny], hi[row + ny + 1])
        if (!end) continue
        const start = Math.min(lo[row], lo[row + 1], lo[row + ny], lo[row + ny + 1]) - 1
        for (let i = start; i <= end; i++) {
          const id = row * nx + i
          let mask = 0
          for (let t = 0; t < 8; t++) {
            const d = density[id + corners[t]] - boundary
            values[t] = d
            if (d > 0) mask |= 1 << t
          }
          if (!mask || mask === 255) continue
          if (count === limit) return
          let x = 0,
            y = 0,
            z = 0,
            cuts = 0
          for (let t = 0; t < 24; t += 2) {
            const a = edges[t],
              c = edges[t + 1]
            if (((mask >> a) ^ (mask >> c)) & 1) {
              const f = values[a] / (values[a] - values[c])
              x += t < 8 ? f : a & 1
              y += t >= 8 && t < 16 ? f : (a >> 1) & 1
              z += t >= 16 ? f : (a >> 2) & 1
              cuts++
            }
          }
          let wx = b[0] + (i - 3 + x / cuts) * h,
            wz = b[2] + (k - 3 + z / cuts) * h
          let wy = b[1] + (j - 3 + y / cuts) * h
          // On a cliff, lifting a buried vertex straight up makes a spike.
          // Pull it into the wet part of its own cell instead.
          if (fall.bed && wy < fall.bed(wx, wz)) {
            let wet = 0
            for (let t = 1; t < 8; t++) if (values[t] > values[wet]) wet = t
            const tx = b[0] + (i - 3 + (wet & 1)) * h,
              ty = b[1] + (j - 3 + ((wet >> 1) & 1)) * h,
              tz = b[2] + (k - 3 + (wet >> 2)) * h
            for (let t = 0; t < 3 && wy < fall.bed(wx, wz); t++) {
              wx = (wx + tx) * 0.5
              wy = (wy + ty) * 0.5
              wz = (wz + tz) * 0.5
            }
            if (wy < fall.bed(wx, wz)) {
              wx = tx
              wy = ty
              wz = tz
            }
          }
          this.points.setXYZ(count, wx, wy, wz)
          this.current((i + x / cuts) * 0.5, (j + y / cuts) * 0.5, (k + z / cuts) * 0.5, count)
          const d = values
          this.normals.setXYZ(
            count,
            d[0] + d[2] + d[4] + d[6] - d[1] - d[3] - d[5] - d[7],
            d[0] + d[1] + d[4] + d[5] - d[2] - d[3] - d[6] - d[7],
            d[0] + d[1] + d[2] + d[3] - d[4] - d[5] - d[6] - d[7],
          )
          let air = 0,
            mass = 0,
            peak = 0
          for (let t = 0; t < 8; t++) {
            const q = id + corners[t]
            air += bubbles[q]
            mass += density[q]
            // Look one sample inward as well. A crossing near a grid
            // face would otherwise leave a transparent stripe on a
            // continuous stream whenever it entered the next cell.
            if (values[t] > 0)
              peak = Math.max(
                peak,
                density[q],
                density[q + (t & 1 ? 1 : -1)],
                density[q + (t & 2 ? nx : -nx)],
                density[q + (t & 4 ? stride : -stride)],
              )
          }
          this.foam.setXY(count, air / mass, peak / boundary)
          vertex[id] = count++
          const flip = !(mask & 1)
          if ((mask & 1) !== ((mask >> 1) & 1)) quad(id, nx, stride, flip)
          if ((mask & 1) !== ((mask >> 2) & 1)) quad(id, stride, 1, flip)
          if ((mask & 1) !== ((mask >> 4) & 1)) quad(id, 1, nx, flip)
        }
      }
    changed(this.points, count)
    changed(this.normals, count)
    changed(this.foam, count)
    changed(this.velocity, count)
    changed(this.ids, n)
    this.setDrawRange(0, n)
  }
}
