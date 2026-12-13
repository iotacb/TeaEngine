import type { Collider, V2, V3 } from './types'
import { clamp } from './math'
import type { PerspectiveCamera } from 'three'

const key = (x: number, z: number) => Math.floor(x / 4) * 65536 + Math.floor(z / 4)
const epsilon = 0.0001

export class CollisionMap {
  readonly boxes: Collider[]
  private readonly cells = new Map<number, Collider[]>()
  constructor(boxes: Collider[]) {
    this.boxes = boxes
    for (const box of boxes) {
      // A one metre halo lets a walker query only its centre cell.
      for (let x = Math.floor((box[0] - 1) / 4); x <= Math.floor((box[3] + 1) / 4); x++)
        for (let z = Math.floor((box[2] - 1) / 4); z <= Math.floor((box[5] + 1) / 4); z++) {
          const k = key(x * 4, z * 4)
          if (!this.cells.has(k)) this.cells.set(k, [])
          this.cells.get(k)!.push(box)
        }
    }
  }
  near(x: number, z: number) {
    return this.cells.get(key(x, z)) || []
  }
  /** Segment against oriented volumes. Exclude a small shell at the
   * target end for subjects which are themselves on a collidable surface. */
  clear(a: V3, b: V3, skipEnd = 0.1) {
    const len = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
    if (len <= skipEnd) return true
    for (const box of this.boxes) {
      let lo = 0.001,
        hi = 1 - skipEnd / len
      for (let j = 0; j < 3 && hi > lo; j++) {
        let min = box[j],
          max = box[j + 3],
          origin = a[j],
          d = b[j] - origin
        if (box.length === 10 && j !== 1) {
          const u = j === 0 ? box[6] : -box[7],
            v = j === 0 ? box[7] : box[6]
          origin = u * (a[0] - (box[0] + box[3]) * 0.5) + v * (a[2] - (box[2] + box[5]) * 0.5)
          d = u * (b[0] - a[0]) + v * (b[2] - a[2])
          max = j === 0 ? box[8] : box[9]
          min = -max
        }
        if (Math.abs(d) < 1e-8) {
          if (origin < min || origin > max) hi = -1
          continue
        }
        const t = (min - origin) / d,
          s = (max - origin) / d
        lo = Math.max(lo, Math.min(t, s))
        hi = Math.min(hi, Math.max(t, s))
      }
      if (hi > lo) return false
    }
    return true
  }
}
/** Test the exact walking footprint. Optional correction is the world-space
 * minimum translation for the walker, including recovery from inside a box. */
export function overlap(x: number, z: number, r: number, b: Collider, correction?: V2) {
  let x0 = b[0],
    z0 = b[2],
    x1 = b[3],
    z1 = b[5],
    c = 1,
    s = 0
  if (b.length === 10) {
    c = b[6]
    s = b[7]
    const dx = x - (x0 + x1) * 0.5,
      dz = z - (z0 + z1) * 0.5
    x = dx * c + dz * s
    z = dz * c - dx * s
    x1 = b[8]
    z1 = b[9]
    x0 = -x1
    z0 = -z1
  }
  let u = x - clamp(x, x0, x1),
    v = z - clamp(z, z0, z1)
  const dd = u * u + v * v
  if (dd >= r * r) return false
  if (correction) {
    if (dd < 1e-12) {
      const alongX = Math.min(x - x0, x1 - x) <= Math.min(z - z0, z1 - z)
      u = alongX ? (x - x0 <= x1 - x ? x0 - r : x1 + r) - x : 0
      v = alongX ? 0 : (z - z0 <= z1 - z ? z0 - r : z1 + r) - z
    } else {
      const push = (r + epsilon) / Math.sqrt(dd) - 1
      u *= push
      v *= push
    }
    correction[0] = c * u - s * v
    correction[1] = s * u + c * v
  }
  return true
}

export type Pose = { x: number; y: number; z: number; yaw: number; pitch: number }
export type WalkInput = { forward: number; strafe: number; run: boolean }
export class Walker {
  readonly map: CollisionMap
  readonly radius = 0.255
  readonly height = 1.77
  readonly step = 0.235
  x = 0
  y = 0
  z = 0
  yaw = 0
  pitch = 0
  private readonly correction: V2 = [0, 0]
  private vx = 0
  private vz = 0
  private vy = 0
  private phase = 0
  private swing = 0
  private roll = 0
  private lift = 0
  private grounded = true
  private tick = 0
  motion = 1
  onStep?: (pose: Pose, running: boolean, landing: boolean) => void
  constructor(map: CollisionMap, pose: Pose) {
    this.map = map
    this.place(pose)
  }
  place(pose: Pose) {
    this.x = pose.x
    this.y = pose.y
    this.z = pose.z
    this.yaw = pose.yaw
    this.pitch = pose.pitch
    this.vx = this.vy = this.vz = this.phase = this.swing = this.roll = this.tick = 0
    this.lift = this.y
    this.grounded = true
  }
  get pose() {
    return { x: this.x, y: this.y, z: this.z, yaw: this.yaw, pitch: this.pitch }
  }
  look(dx: number, dy: number) {
    this.yaw -= dx
    this.pitch = clamp(this.pitch - dy, -1.43, 1.43)
    this.roll = clamp(this.roll - dx * 0.037, -0.014, 0.014)
  }
  /** Fixed 120 Hz collision ticks keep thin railings solid at low frame rates. */
  update(seconds: number, input: WalkInput) {
    this.tick += clamp(seconds, 0, 0.125)
    const accel = 1 / 120
    while (this.tick >= accel) {
      this.move(accel, input)
      this.tick -= accel
    }
  }
  private move(dt: number, input: WalkInput) {
    const { forward, strafe, run } = input
    const speed = (run ? 4.05 : 2.08) / Math.max(1, Math.hypot(strafe, forward))
    const cos = Math.cos(this.yaw),
      sin = Math.sin(this.yaw)
    const a = 1 - Math.exp(-dt * (this.grounded ? 15 : 4))
    this.vx += (speed * (strafe * cos - forward * sin) - this.vx) * a
    this.vz += (speed * (-forward * cos - strafe * sin) - this.vz) * a
    let x = this.x + this.vx * dt,
      z = this.z + this.vz * dt
    const solids = this.map.near(x, z)
    const top = this.y + this.height,
      foot = this.y + (this.grounded ? this.step : epsilon)
    // Project the circle out of walls, preserving tangential movement.
    for (let iter = 0; iter < 3; iter++) {
      let touched = false
      for (const b of solids) {
        if (b[4] <= foot || b[1] >= top - epsilon) continue
        if (!overlap(x, z, this.radius, b, this.correction)) continue
        x += this.correction[0]
        z += this.correction[1]
        touched = true
      }
      if (!touched) break
    }
    let floor = -Infinity,
      ceiling = Infinity
    for (const b of solids) {
      if (!overlap(x, z, this.radius - 0.001, b)) continue
      if (b[4] <= foot) floor = Math.max(floor, b[4])
      if (b[1] >= top - epsilon) ceiling = Math.min(ceiling, b[1])
    }
    if (floor + this.height > ceiling + epsilon) return
    this.vy -= dt * 12.8
    let landed = false
    if (this.y + this.vy * dt <= floor || (this.grounded && floor >= this.y - this.step)) {
      landed = !this.grounded && this.vy < -2.95
      this.y = floor
      this.vy = 0
      this.grounded = true
    } else {
      this.y += this.vy * dt
      this.grounded = false
    }
    const distance = Math.hypot(x - this.x, z - this.z)
    this.x = x
    this.z = z
    this.lift += (this.y - this.lift) * (1 - Math.exp(-(this.grounded ? 16 : 21) * dt))
    const k = 1 - Math.exp(-10 * dt)
    this.swing += ((this.grounded ? clamp((distance / dt) * 0.51, 0, 1.38) : 0) - this.swing) * k
    this.roll += (-0.003 * strafe - this.roll) * k
    const prev = Math.floor(this.phase / Math.PI)
    if (this.grounded) this.phase += (distance * Math.PI) / (run ? 1.23 : 0.86)
    if (landed) this.onStep?.(this.pose, false, true)
    else if (Math.floor(this.phase / Math.PI) !== prev) this.onStep?.(this.pose, run, false)
  }
  camera(cam: PerspectiveCamera, time: number, steady = false) {
    const bob = this.swing * this.motion * (steady ? 0.08 : 0.36),
      s = this.phase
    const side = Math.sin(s) * bob * 0.032
    const breath = Math.sin(time * 1.82) * 0.0018 * this.motion
    cam.position.set(
      this.x + Math.cos(this.yaw) * side,
      this.lift + 1.63 + breath - Math.cos(s * 2) * 0.027 * bob,
      this.z - Math.sin(this.yaw) * side,
    )
    cam.rotation.set(
      this.pitch + 0.0067 * Math.sin(s * 2 + 0.42) * bob,
      this.yaw - 0.006 * Math.sin(s) * bob,
      this.roll * this.motion * (steady ? 0.22 : 1) - 0.0075 * Math.sin(s + 0.46) * bob,
      'YXZ',
    )
  }
}
