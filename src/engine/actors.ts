import { Box3, Group, Matrix4, Mesh, Vector3, type Material, type Ray } from 'three'
import { Kind } from './types'
import type { Content } from './load'

type Part = Content['pieces'][number]
export type Pass = 'sun' | 'mirror' | 'full' | 'torch' | 'dynamic'
export type MaterialSelector = (kind: number, pass: Pass) => Material

/** An instance of a cooked model. Its children share the level's vertex and
 * index streams. Transform the group, or parent one instance under another. */
export class Actor extends Group {
  casts = true
  reflected = true
  pickable = true
  readonly bounds = new Box3()
  readonly parts: { kind: number; mesh: Mesh }[] = []
  private readonly local = new Box3()
  private readonly last = new Matrix4()
  private state = -1
  constructor(
    readonly model: string,
    templates: Part[],
    select: MaterialSelector,
  ) {
    super()
    this.name = model
    for (const { part, geometry } of templates) {
      this.local.union(geometry.boundingBox!)
      const mesh = new Mesh(geometry, select(part.kind, 'full'))
      mesh.renderOrder = part.kind
      mesh.matrixAutoUpdate = false
      this.add(mesh)
      this.parts.push({ kind: part.kind, mesh })
    }
  }
  /** @internal Bits identify the caches potentially affected by this change. */
  updateState(root: Group) {
    let current = this.parent
    while (current && current !== root && current.visible) current = current.parent
    const state = current === root && this.visible ? 1 + (this.casts ? 2 : 0) + (this.reflected ? 4 : 0) : 0
    if (state === this.state && (!state || this.matrixWorld.equals(this.last))) return 0
    const changes = Math.max(0, this.state) | state
    this.state = state
    this.last.copy(this.matrixWorld)
    if (state) this.bounds.copy(this.local).applyMatrix4(this.matrixWorld)
    else this.bounds.makeEmpty()
    return changes
  }
}

/** All passes consume the same transforms. A moving actor invalidates the
 * small dynamic shadow map, never the static architectural depth cache. */
export class ActorLayer {
  readonly root = new Group()
  readonly casters = new Box3()
  private readonly templates = new Map<string, Part[]>()
  private readonly instances = new Set<Actor>()
  private readonly hit = new Vector3()
  private dirty = 0
  constructor(
    pieces: Part[],
    private readonly select: MaterialSelector,
  ) {
    for (const piece of pieces) {
      const name = piece.part.model
      if (!name) continue
      if (!this.templates.has(name)) this.templates.set(name, [])
      this.templates.get(name)!.push(piece)
    }
  }
  get count() {
    return this.instances.size
  }
  /** @internal Current visible bounds after sync, including non-casters. */
  intersects(box: Box3) {
    for (const actor of this.instances) if (box.intersectsBox(actor.bounds)) return true
    return false
  }
  spawn(name: string) {
    const templates = this.templates.get(name)
    if (!templates) throw Error('Unknown Tea model ' + name)
    const actor = new Actor(name, templates, this.select)
    this.root.add(actor)
    this.instances.add(actor)
    return actor
  }
  despawn(actor: Actor) {
    if (!this.instances.has(actor)) return
    actor.traverse(child => {
      if (child instanceof Actor) {
        child.bounds.makeEmpty()
        this.instances.delete(child)
      }
    })
    actor.removeFromParent()
    this.dirty = 7
  }
  clear() {
    for (const actor of this.instances) actor.bounds.makeEmpty()
    this.root.clear()
    this.instances.clear()
    this.dirty = 7
  }
  private refresh() {
    this.root.updateMatrixWorld()
    this.casters.makeEmpty()
    for (const actor of this.instances) {
      this.dirty |= actor.updateState(this.root)
      if (actor.casts) this.casters.union(actor.bounds)
    }
  }
  /** Nearest visible world-space bounds intersected by a normalized ray.
   * To prevent picking through walls use CollisionMap.clear on the hit. */
  pick(ray: Ray, maxDistance = Infinity) {
    this.refresh()
    let actor: Actor | undefined
    const point = new Vector3()
    for (const instance of this.instances) {
      if (!instance.pickable || instance.bounds.isEmpty() || !ray.intersectBox(instance.bounds, this.hit)) continue
      const d = ray.origin.distanceTo(this.hit)
      if (d > maxDistance) continue
      maxDistance = d
      actor = instance
      point.copy(this.hit)
    }
    return actor ? { actor, point, distance: maxDistance } : undefined
  }
  /** @internal */
  sync() {
    if (this.instances.size || this.dirty) this.refresh()
    const changed = this.dirty
    this.dirty = 0
    return changed
  }
  /** @internal */
  prepare(pass: Pass) {
    this.root.visible = pass !== 'sun'
    if (!this.root.visible) return
    for (const actor of this.instances) {
      const enabled = pass === 'full' || (pass === 'mirror' ? actor.reflected : actor.casts)
      for (const { mesh, kind } of actor.parts) {
        mesh.visible =
          enabled && (pass === 'full' || (kind !== Kind.glass && (kind !== Kind.decal || pass === 'mirror')))
        if (mesh.visible) mesh.material = this.select(kind, pass)
      }
    }
  }
}
