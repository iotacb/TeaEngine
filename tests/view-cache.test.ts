import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera } from 'three'
import { ViewCache } from '../src/engine/view-cache'

test('subpixel reuse compares with the last rendered pose and honours lens changes', () => {
  const view = new ViewCache()
  const cam = new PerspectiveCamera(65, 1.77, 0.04, 90)
  cam.position.set(1, 1.68, 4)
  cam.updateMatrixWorld()
  assert.equal(view.reusable(cam, 500, 2, 0.5), false)
  view.save(cam, 1.2)
  assert.equal(view.time, 1.2)
  for (let i = 1; i <= 5; i++) {
    cam.position.y += 0.00046
    cam.updateMatrixWorld()
    assert.equal(view.reusable(cam, 500, 2, 0.5), i < 5)
  }
  assert.equal(view.reusable(cam, 500, 8, 0.5), true)
  view.save(cam, 1.5)
  cam.rotation.y = 0.0012
  cam.updateMatrixWorld()
  assert.equal(view.reusable(cam, 500, 8, 0.5), false)
  assert.equal(view.reusable(cam, 200, 8, 0.5), true)
  cam.zoom = 2
  cam.updateProjectionMatrix()
  assert.equal(view.reusable(cam, 200, 8, 0.5), false)
  view.save(cam, 1.9)
  assert.equal(view.reusable(cam, 1200, 1, 0.1), true)
  view.invalidate()
  assert.equal(view.reusable(cam, 1200, 1, 0.1), false)
})
