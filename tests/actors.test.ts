import test from 'node:test'
import assert from 'node:assert/strict'
import { Box3, BufferGeometry, MeshBasicMaterial, Ray, Vector3 } from 'three'
import { ActorLayer } from '../src/engine/actors'
import { Kind, type Chunk } from '../src/engine/types'

function layer() {
  const geometry = new BufferGeometry()
  geometry.boundingBox = new Box3(new Vector3(-1, -1, -1), new Vector3(1, 1, 1))
  const part: Chunk = {
    model: 'clock',
    bounds: [-1, -1, -1, 1, 1, 1],
    kind: Kind.solid,
    spaces: 0,
    detail: 0,
    start: 0,
    length: 6,
    reducedStart: 6,
    reducedLength: 6,
  }
  const material = new MeshBasicMaterial()
  return new ActorLayer([{ part, geometry }], () => material)
}

test('repeated actors share geometry and hierarchical transforms dirty only the affected passes', () => {
  const units = layer()
  const a = units.spawn('clock'),
    b = units.spawn('clock')
  assert.equal(a.parts[0].mesh.geometry, b.parts[0].mesh.geometry)
  b.position.set(1, 2, 3)
  a.add(b)
  a.position.x = 4
  a.scale.x = 2
  assert.equal(units.sync(), 7)
  assert.equal(units.sync(), 0)
  assert.deepEqual(b.bounds.min.toArray(), [4, 1, 2])
  assert.deepEqual(units.casters.max.toArray(), [8, 3, 4])
  b.casts = false
  assert.ok(units.sync() & 2)
  b.position.y++
  assert.equal(units.sync(), 5)
  units.prepare('dynamic')
  assert.equal(a.parts[0].mesh.visible, true)
  assert.equal(b.parts[0].mesh.visible, false)
  units.prepare('mirror')
  assert.equal(b.parts[0].mesh.visible, true)
  a.visible = false
  units.sync()
  assert.ok(b.bounds.isEmpty())
  assert.ok(units.casters.isEmpty())
  units.despawn(a)
  assert.equal(units.count, 0)
  assert.throws(() => units.spawn('unlisted'), /Unknown Tea model/)
})
test('ray picking updates transforms before drawing and respects distance and visibility', () => {
  const units = layer(),
    a = units.spawn('clock'),
    b = units.spawn('clock')
  const ray = new Ray(new Vector3(), new Vector3(0, 0, -1))
  a.position.z = -7
  b.position.z = -4
  assert.equal(units.pick(ray, 2), undefined)
  assert.equal(units.pick(ray)?.actor, b)
  assert.equal(units.pick(ray)?.distance, 3)
  assert.ok(units.sync() & 2)
  b.pickable = false
  assert.equal(units.pick(ray)?.actor, a)
  a.visible = false
  assert.equal(units.pick(ray), undefined)
  units.clear()
  assert.equal(units.count, 0)
})
