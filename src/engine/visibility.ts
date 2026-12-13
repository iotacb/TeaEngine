import { Box3, Frustum, Matrix4, Vector3, type Camera } from 'three'
import type { AABB, WorldData } from './types'

function volume(a: AABB) {
  return new Box3(new Vector3().fromArray(a), new Vector3().fromArray(a, 3))
}
type Aperture = { a: number; b: number; box: Box3; x0: number; y0: number; x1: number; y1: number }
const all = -1

/** Restrict draws to rooms visible through a chain of overlapping doorways.
 * Door bounds can be thick. A doorway crossing the near plane deliberately
 * keeps its parent window, avoiding flicker as the eye passes the threshold. */
export class Visibility {
  private readonly matrix = new Matrix4()
  readonly frustum = new Frustum()
  private readonly crop = new Matrix4()
  private readonly mirroredGate = new Box3()
  private readonly spaces: { mask: number; boxes: Box3[]; frustum: Frustum; rect: number[] }[]
  private readonly portals: Aperture[]
  private readonly lookup = new Map<number, number[]>()
  private readonly receivers: { plane: number; spaces: number; box: Box3; active: boolean }[]
  readonly visibleReceivers: { plane: number; box: Box3 }[] = []
  mask = all
  planes = 0
  /** A previously hidden surface entered the frame and can sample pixels
   * outside the old scissor, even if the camera motion was subpixel. */
  newReceivers = 0
  constructor(world: WorldData, trackReceivers = true) {
    const graph = world.config.visibility
    this.spaces =
      graph?.spaces.map(s => ({
        mask: s.mask,
        boxes: s.bounds.map(b => volume(b).expandByScalar(0.04)),
        frustum: new Frustum(),
        rect: [1, 1, -1, -1],
      })) ?? []
    this.portals =
      graph?.portals.map(p => ({
        a: p.a,
        b: p.b,
        box: volume(p.bounds).expandByScalar(0.075),
        x0: -1,
        y0: -1,
        x1: 1,
        y1: 1,
      })) ?? []
    this.receivers = []
    for (const r of trackReceivers ? (world.receivers ?? []) : []) {
      const box = volume(r.bounds)
      // Painted strips can be slightly raised above the same wet floor.
      // Grow its bounds vertically instead of projecting every stripe.
      const parent = this.receivers.find(
        p =>
          p.plane === r.plane &&
          p.spaces === r.spaces &&
          p.box.min.x <= box.min.x &&
          p.box.min.z <= box.min.z &&
          p.box.max.x >= box.max.x &&
          p.box.max.z >= box.max.z,
      )
      if (parent) parent.box.union(box)
      else this.receivers.push({ plane: r.plane, spaces: r.spaces, box, active: false })
    }
    for (const space of this.spaces) this.lookup.set(space.mask, space.rect)
  }
  private project(p: Aperture, eyeHeight: number, mirrorHeight?: number) {
    let box = p.box
    // A ray to a puddle can cross a doorway before it hits the floor
    // and a second one after the bounce. In the virtual camera the first
    // crossing lies BELOW the floor. Keep the union of both apertures,
    // clipping the pre-bounce half to the height of the real observer.
    if (mirrorHeight !== undefined && box.min.y <= eyeHeight && box.max.y >= mirrorHeight) {
      box = this.mirroredGate.copy(box)
      box.min.y = Math.min(box.min.y, 2 * mirrorHeight - Math.min(eyeHeight, box.max.y))
    }
    if (!this.frustum.intersectsBox(box)) {
      p.x1 = -2
      p.x0 = 2
      return
    }
    const e = this.matrix.elements
    p.x0 = p.y0 = 1
    p.x1 = p.y1 = -1
    for (let i = 0; i < 8; i++) {
      const x = i & 1 ? box.min.x : box.max.x,
        y = i & 2 ? box.min.y : box.max.y,
        z = i & 4 ? box.min.z : box.max.z
      const w = e[3] * x + e[7] * y + e[11] * z + e[15]
      if (w < 0.075) {
        p.x0 = p.y0 = -1
        p.x1 = p.y1 = 1
        return
      }
      const u = (e[0] * x + e[4] * y + e[8] * z + e[12]) / w,
        v = (e[1] * x + e[5] * y + e[9] * z + e[13]) / w
      p.x0 = Math.min(p.x0, u)
      p.x1 = Math.max(p.x1, u)
      p.y0 = Math.min(p.y0, v)
      p.y1 = Math.max(p.y1, v)
    }
  }
  // Each room only propagates when its visible rectangle grows. A chain
  // of doors can loop, but every edge is selected from a finite set of
  // projected portal bounds. Dense graphs never enumerate all simple paths.
  private propagate(observer: Vector3, mirrorHeight?: number) {
    let work = 0
    for (const s of this.spaces) {
      const r = s.rect
      r[0] = r[1] = 1
      r[2] = r[3] = -1
      for (const b of s.boxes)
        if (b.containsPoint(observer)) {
          r[0] = r[1] = -1
          r[2] = r[3] = 1
          work |= s.mask
          break
        }
    }
    for (const p of this.portals) this.project(p, observer.y, mirrorHeight)
    while (work) {
      const bit = work & -work
      work ^= bit
      this.mask |= bit
      const window = this.lookup.get(bit)!
      for (const p of this.portals) {
        const id = p.a === bit ? p.b : p.b === bit ? p.a : 0
        if (!id) continue
        const l = Math.max(window[0], p.x0),
          b = Math.max(window[1], p.y0)
        const r = Math.min(window[2], p.x1),
          t = Math.min(window[3], p.y1)
        if (l > r || b > t) continue
        const rect = this.lookup.get(id)!
        if (l >= rect[0] && b >= rect[1] && r <= rect[2] && t <= rect[3]) continue
        rect[0] = Math.min(rect[0], l)
        rect[1] = Math.min(rect[1], b)
        rect[2] = Math.max(rect[2], r)
        rect[3] = Math.max(rect[3], t)
        work |= id
      }
    }
  }
  update(camera: Camera, observer: Vector3, disable = false, window?: Matrix4, mirrorHeight?: number) {
    this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    if (window) this.matrix.premultiply(window)
    this.frustum.setFromProjectionMatrix(this.matrix)
    this.mask = 0
    if (this.spaces.length && !disable) this.propagate(observer, mirrorHeight)
    if (!this.mask) this.mask = all
    else
      for (const s of this.spaces)
        if (s.mask & this.mask) {
          // Narrow the view to the union of visible windows for each space.
          const [x0, y0, x1, y1] = s.rect
          const w = Math.max(0.001, x1 - x0),
            h = Math.max(0.001, y1 - y0)
          this.crop.makeScale(2 / w, 2 / h, 1).setPosition(-(x1 + x0) / w, -(y1 + y0) / h, 0)
          s.frustum.setFromProjectionMatrix(this.crop.multiply(this.matrix))
        }
    this.planes = this.receivers.length ? 0 : all
    this.visibleReceivers.length = 0
    this.newReceivers = 0
    for (const receiver of this.receivers) {
      const wasActive = receiver.active
      receiver.active = this.visible(receiver.spaces, receiver.box)
      if (receiver.active) {
        if (!wasActive) this.newReceivers |= 1 << receiver.plane
        this.planes |= 1 << receiver.plane
        this.visibleReceivers.push(receiver)
      }
    }
  }
  visible(spaces: number, box: Box3) {
    if (!spaces || this.mask === all) return this.frustum.intersectsBox(box)
    const bits = spaces & this.mask
    if (bits) for (const s of this.spaces) if (bits & s.mask && s.frustum.intersectsBox(box)) return true
    return false
  }
}
