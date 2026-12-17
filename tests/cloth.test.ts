import test from 'node:test'
import assert from 'node:assert/strict'
import { Box3, BufferGeometry, MeshBasicMaterial, Ray, Vector3 } from 'three'
import { ClothField, type ClothOptions, type ClothContact } from '../src/engine/cloth'
import { ActorLayer } from '../src/engine/actors'
import { Walker, CollisionMap } from '../src/engine/walk'
import { type Chunk, type V3 } from '../src/engine/types'

const curtain: ClothOptions = { top: [0, 2.4, 0], size: [2, 2.2], segments: [16, 20], folds: 4 }

test('gravity, wind and a local impulse preserve pins across frame rates, pauses and resets', () => {
  const a = new ClothField(),
    b = new ClothField()
  const options = { ...curtain, wind: [0, 0, 0.62] as V3 }
  const cloth = a.add(options),
    other = b.add(options)
  const initial = cloth.positions.slice()
  for (const sheet of [cloth, other]) {
    assert.equal(sheet.impulse([10, 1, 0], [0, 0, 2]), false)
    assert.ok(sheet.impulse([0, 1.3, 0], [0, 0, 5]))
  }
  for (let i = 0; i < 3; i++) a.advance(1 / 60)
  assert.ok(cloth.point(8, 10)[2] > 0.09)
  for (let i = 3; i < 30; i++) a.advance(1 / 60)
  for (let i = 0; i < 6; i++) b.advance(1 / 12)
  assert.deepEqual(cloth.positions, other.positions)
  assert.deepEqual(cloth.positions.slice(0, cloth.columns * 3), initial.slice(0, cloth.columns * 3))
  // The initial push travels down to the hem.
  assert.ok(cloth.point(8, 20)[2] > 0.12)
  const frozen = cloth.positions.slice()
  a.advance(0)
  a.advance(NaN)
  assert.deepEqual(cloth.positions, frozen)
  a.clear()
  assert.deepEqual(cloth.positions, initial)
  assert.equal(a.sheets.size, 1)
  assert.ok(a.remove(cloth))
  assert.equal(a.remove(cloth), false)
  a.advance(0.1)
  assert.deepEqual(cloth.positions, initial)
})

test('walking through a curtain parts it, clears the capsule and lets it settle', () => {
  const field = new ClothField(),
    sheet = field.add(curtain)
  const player = new Walker(new CollisionMap([[-5, -1, -5, 5, 0, 5]]), { x: 0, y: 0, z: 0.9, yaw: 0, pitch: 0 })
  let touches = 0,
    deepest = 0
  const stop = field.trackWalker(player, ({ cloth, normal, depth }) => {
    assert.equal(cloth, sheet)
    assert.ok(Math.abs(Math.hypot(...normal) - 1) < 1e-5)
    deepest = Math.max(deepest, depth)
    touches++
  })
  let deflection = 0
  for (let i = 0; i < 130; i++) {
    player.update(1 / 60, { forward: 1, strafe: 0, run: false })
    field.advance(1 / 60)
    const p = sheet.positions
    for (let k = sheet.columns * 3; k < p.length; k += 3) {
      const h = Math.max(0, player.radius - p[k + 1], p[k + 1] - player.height + player.radius)
      assert.ok(Math.hypot(p[k] - player.x, h, p[k + 2] - player.z) >= player.radius + sheet.thickness - 1e-5)
    }
    deflection = Math.min(deflection, sheet.point(8, 13)[2])
  }
  assert.ok(player.z < -3 && touches > 10 && deepest > 0 && deflection < -0.36)
  assert.equal(stop(), true)
  for (let i = 0; i < 60; i++) field.advance(0.1)
  assert.ok(Math.abs(sheet.point(8, 20)[2]) < 0.08)
})

test('picking finds the nearest deformed sheet from either face and follows a drag', () => {
  const field = new ClothField()
  const back = field.add({ ...curtain, folds: 0, top: [0, 2.4, -1] })
  const front = field.add({ ...curtain, folds: 0 })
  const ray = new Ray(new Vector3(0.003, 1.301, 2), new Vector3(0, 0, -1))
  assert.equal(field.pick(ray, 1.99), undefined)
  const grip = field.pick(ray)!
  assert.equal(grip.cloth, front)
  assert.deepEqual([grip.column, grip.row], [8, 10])
  assert.ok(Math.abs(grip.distance - 2) < 1e-5)
  front.pin(grip.column, grip.row, [0, 1.3, 0.57])
  field.advance(0.12)
  assert.ok(field.pick(ray)!.distance < 1.46)
  ray.origin.z = -2
  ray.direction.z = 1
  assert.equal(field.pick(ray)!.cloth, back)
  field.remove(back)
  assert.equal(field.pick(ray)!.cloth, front)
  ray.origin.x = 3
  assert.equal(field.pick(ray), undefined)
})

test('sphere sweeps find the first cloth face, pinned edge and corners even between particles', () => {
  const field = new ClothField()
  const pose: ClothOptions = { top: [0, 2, 0], size: [2, 2], segments: [2, 2], thickness: 0.02 }
  field.add({ ...pose, top: [0, 2, -1] })
  const sheet = field.add(pose)
  const saved = sheet.positions.slice()
  const front = field.sweepSphere([0.3, 1.65, 30], [0.3, 1.65, -30], 0.08)!
  assert.equal(front.cloth, sheet)
  assert.ok(Math.abs(front.fraction * 60 - 29.9) < 1e-6)
  assert.ok(Math.abs(front.center[2] - 0.1) < 1e-6 && front.normal[2] > 0.999)
  const edge = field.sweepSphere([0.52, 2.06, -0.5], [0.52, 2.06, 1], 0.08)!
  assert.equal(edge.cloth, sheet)
  assert.ok(Math.abs(edge.point[1] - 2) < 1e-6)
  assert.ok(Math.abs(edge.center[2] + 0.08) < 1e-6)
  assert.ok(Math.abs(edge.normal[1] - 0.6) < 1e-5 && edge.normal[2] < -0.79)
  const corner = field.sweepSphere([-1.06, 2.06, 0.5], [-1.06, 2.06, -0.5], 0.08)!
  assert.deepEqual(corner.point, [-1, 2, 0])
  assert.ok(corner.normal[0] < -0.59 && corner.normal[1] > 0.59)
  assert.equal(field.sweepSphere([0, 2.101, 2], [0, 2.101, -2], 0.08), undefined)
  assert.equal(field.sweepSphere([0, 1, 0.1], [0, 1, 2], 0.08), undefined)
  assert.deepEqual(sheet.positions, saved)
})

test('swept objects follow deformed cloth, resolve initial overlap and can still clear an opening', () => {
  const field = new ClothField()
  const sheet = field.add({ ...curtain, folds: 0 })
  assert.equal(field.sweepSphere([0, 1.3, 1], [0, 1.3, 0.41], 0.1), undefined)
  sheet.pin(8, 10, [0, 1.3, 0.6])
  const hit = field.sweepSphere([0, 1.3, 1], [0, 1.3, 0.41], 0.1)!
  assert.ok(hit.normal[2] > 0.999 && Math.abs(hit.center[2] - 0.718) < 1e-6)
  const overlap = field.sweepSphere([0, 1.3, 0.67], [0, 1.3, 0.67], 0.1)!
  assert.equal(overlap.fraction, 0)
  assert.ok(Math.abs(overlap.center[2] - 0.718) < 1e-6)
  field.clear()
  assert.equal(field.sweepSphere([0, 1.3, 1], [0, 1.3, 0.41], 0.1), undefined)
  assert.equal(field.sweepSphere([1.3, 1.3, 1], [1.3, 1.3, -1], 0.1), undefined)
  assert.throws(() => field.sweepSphere([0, 1, 1], [0, 1, 0], -1), RangeError)
  assert.throws(() => field.sweepSphere([0, NaN, 1], [0, 1, 0], 0.1), RangeError)
})

test('a fast external sphere crosses in a single frame and unregistering stops further contacts', () => {
  const field = new ClothField(),
    sheet = field.add(curtain)
  let center: V3 = [0, 1.3, -1],
    hit: ClothContact | undefined
  const stop = field.track(
    () => ({ center, radius: 0.16 }),
    event => {
      hit = event
    },
  )
  field.advance(1 / 90)
  center = [0, 1.3, 1]
  field.advance(1 / 90)
  assert.ok(hit && hit.normal[2] > 0.8)
  const first = sheet.point(8, 10)[2]
  assert.ok(first > 0)
  field.advance(1 / 90)
  assert.ok(sheet.point(8, 10)[2] > first)
  stop()
  field.clear()
  field.advance(0.04)
  assert.ok(Math.abs(sheet.point(8, 10)[2]) < 0.03)
})

test('tracked actor boxes use world bounds, ignore hidden props and release on despawn', () => {
  const geometry = new BufferGeometry()
  geometry.boundingBox = new Box3(new Vector3(-0.25, -0.25, -0.15), new Vector3(0.25, 0.25, 0.15))
  const mat = new MeshBasicMaterial()
  const layer = new ActorLayer([{ geometry, part: { model: 'case', kind: 0 } as Chunk }], () => mat)
  const prop = layer.spawn('case')
  prop.position.y = 1.3
  const field = new ClothField(),
    sheet = field.add(curtain)
  let contacts = 0
  field.trackActor(prop, () => contacts++)
  layer.sync()
  field.advance(0.05)
  assert.ok(Math.abs(sheet.point(8, 10)[2]) >= 0.15)
  assert.equal(contacts, 1)
  prop.visible = false
  layer.sync()
  field.clear()
  field.advance(0.05)
  assert.equal(contacts, 1)
  assert.ok(Math.abs(sheet.point(8, 10)[2]) < 0.02)
  layer.despawn(prop)
  field.advance(0.05)
  assert.equal(contacts, 1)
})

test('pins move, release and reset, and a horizontal sheet drapes onto supports', () => {
  const field = new ClothField(),
    sheet = field.add({ ...curtain, folds: 0, pitch: Math.PI / 2, pins: 'none', floor: 0 })
  const start = sheet.point(8, 0)
  sheet.pin(8, 0, [0, 3, 0])
  field.advance(0.12)
  assert.deepEqual(sheet.point(8, 0), [0, 3, 0])
  sheet.unpin(8, 0)
  field.track(() => ({ min: [-0.33, 0, -1.7], max: [0.33, 1.1, -0.65] }))
  for (let i = 0; i < 20; i++) field.advance(0.1)
  assert.ok(sheet.positions.every(Number.isFinite))
  for (let k = 1; k < sheet.positions.length; k += 3) assert.ok(sheet.positions[k] >= sheet.thickness - 1e-5)
  assert.ok(sheet.point(8, 0)[1] < 2.3)
  sheet.reset()
  assert.deepEqual(sheet.point(8, 0), start)
})

test('a thin nested actor stops displacing cloth when its parent is removed', () => {
  const geometry = new BufferGeometry()
  geometry.boundingBox = new Box3(new Vector3(-0.25, -0.25, 0), new Vector3(0.25, 0.25, 0))
  const mat = new MeshBasicMaterial()
  const layer = new ActorLayer([{ geometry, part: { model: 'sign', kind: 0 } as Chunk }], () => mat)
  const field = new ClothField()
  field.add({ ...curtain, folds: 0 })
  let hits = 0
  for (const clear of [false, true]) {
    const root = layer.spawn('sign')
    const prop = layer.spawn('sign')
    root.add(prop)
    root.position.y = 1.3
    layer.sync()
    const stop = field.trackActor(prop, () => hits++)
    hits = 0
    field.clear()
    field.advance(0.02)
    assert.equal(hits, 1)
    if (clear) layer.clear()
    else layer.despawn(root)
    field.clear()
    field.advance(0.02)
    assert.equal(hits, 1)
    stop()
  }
})

test('reject invalid cloth geometry, contacts, pins and dynamics', () => {
  const f = new ClothField()
  for (const bad of [
    { size: [-1, 1] },
    { segments: [10, 99] },
    { folds: 7 },
    { pins: [[99, 0]] },
    { wind: [0, NaN, 0] },
    { bend: -1 },
    { opacity: 2 },
  ])
    assert.throws(() => f.add({ ...curtain, ...bad } as ClothOptions), RangeError)
  assert.equal(f.sheets.size, 0)
  const c = f.add(curtain)
  assert.throws(() => c.pin(17, 0), RangeError)
  assert.throws(() => c.point(1, 21), RangeError)
  assert.throws(() => c.impulse([0, 0, 0], [0, 0, 0], -1), RangeError)
  f.track(() => ({ center: [0, 0, 0], radius: 0.5, height: 0.1 }))
  assert.throws(() => f.advance(0.05), RangeError)
})
