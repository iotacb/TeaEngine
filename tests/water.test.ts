import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { WaterField } from '../src/engine/water'
import { Walker, CollisionMap } from '../src/engine/walk'
import { FX, type WorldData, type V3 } from '../src/engine/types'

const level: WorldData = JSON.parse(readFileSync('public/meridian/world.json', 'utf8'))

test('waves propagate, decay, stay on their plane and use a bounded queue', () => {
  const world: WorldData = {
    ...level,
    receivers: [{ plane: 0, spaces: 0, bounds: [-8, -0.01, -8, 8, 0.01, 8], fx: FX.water, wet: 0.8 }],
  }
  const water = new WaterField(world, { data: [128, 128, 128, 255], width: 1, height: 1 })
  assert.equal(water.disturb([1, 0, 9]), 0)
  assert.equal(water.disturb([1, -0.2, 0]), 0)
  const point: V3 = [0, 0, 0]
  for (let i = 0; i < 8; i++) {
    point[0] = i
    assert.equal(water.disturb(point), 0.8)
  }
  water.advance(0.1)
  assert.equal(water.count, 6)
  assert.equal(water.fronts[0].x, 2)
  const radius = water.fronts[0].w,
    height = water.heights[0]
  water.advance(0.65)
  assert.ok(water.fronts[0].w > radius && water.heights[0] < height)
  water.disturb([3, 0, 1])
  water.advance(0.9)
  assert.equal(water.count, 1)
  assert.equal(water.fronts[0].z, 1)
  water.clear()
  assert.equal(water.count, 0)
})

test('a fall emits a single landing event on the surface, even with 12 Hz input', () => {
  const walker = new Walker(new CollisionMap([[-2, -1, -2, 2, 0, 2]]), { x: 0, y: 1.75, z: 0, pitch: 0, yaw: 0 })
  const events: number[] = []
  walker.onStep = (p, _run, land) => {
    if (land) events.push(p.y)
  }
  for (let i = 0; i < 20; i++) walker.update(1 / 12, { forward: 0, strafe: 0, run: false })
  assert.deepEqual(events, [0])
})
