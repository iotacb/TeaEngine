import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Vector4 } from 'three'
import { Optics } from '../src/engine/optics'

test('thin lens blur follows the signed circle of confusion in physical units', () => {
  const lens = new Optics(),
    uniforms = new Vector4()
  assert.deepEqual(lens.parameters(uniforms, 1920).toArray(), [0, 0, 0, 0])
  Object.assign(lens, { fStop: 2, focalLength: 50, focusDistance: 2, locked: true })
  const radius = (z: number, width = 1920) => {
    const [scale, f, power, hold] = lens.parameters(uniforms, width).toArray()
    assert.equal(hold, 1)
    return (scale * (power - 1 / z)) / (1 - f * power)
  }
  assert.equal(radius(2), 0)
  assert.ok(Math.abs(radius(1) + radius(Infinity)) < 0.0001)
  assert.ok(Math.abs(radius(Infinity) - 17.094) < 0.001)
  const atThree = radius(3)
  assert.equal(radius(3, 3840), 2 * atThree)
  lens.fStop = 4
  assert.equal(radius(3), atThree / 2)
  lens.focalLength = 35
  assert.ok(radius(3) < atThree * 0.25)
})

test('matching a projection follows the film gate across rotation and zoom', () => {
  const lens = new Optics()
  for (const aspect of [0.46, 1, 16 / 9]) {
    const cam = new PerspectiveCamera((2 * Math.atan(36 / 70 / Math.max(1, aspect)) * 180) / Math.PI, aspect)
    for (const zoom of [1, 1.5, 2]) {
      cam.zoom = zoom
      cam.updateProjectionMatrix()
      lens.matchCamera(cam)
      assert.ok(Math.abs(lens.focalLength - 35 * zoom) < 1e-10)
    }
  }
})

test('camera defaults to centre metering and rejects invalid aperture settings', () => {
  const lens = new Optics(),
    v = new Vector4()
  lens.fStop = 1.8
  assert.equal(lens.parameters(v, 1200).z, 0)
  lens.focusDistance = -1
  assert.throws(() => lens.parameters(v, 1200))
  lens.focusDistance = 0
  lens.sensor = 0
  assert.throws(() => lens.parameters(v, 1200))
})
