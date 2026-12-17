import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Box3, Matrix4, PerspectiveCamera, Vector3, Vector4 } from 'three'
import { ReflectionWindow } from '../src/engine/reflection-window'
import { random } from '../src/engine/math'

function patch(x: number, z: number, width: number, depth: number, y = 0) {
  return new Box3(
    new Vector3(x - width / 2, y - 0.023, z - depth / 2),
    new Vector3(x + width / 2, y + 0.023, z + depth / 2),
  )
}
test('a changing reflection budget has stable allocation thresholds and a conservative fallback', () => {
  const window = new ReflectionWindow()
  assert.equal(window.scale(0.68), 1)
  function scale(area: number, previous = 1) {
    window.reset()
    window.add(new Box3(new Vector3(-1, -1, 0), new Vector3(1, -1 + 2 * area, 0.3)), new Matrix4())
    return window.scale(previous)
  }
  assert.equal(scale(0.02), 0.68)
  assert.equal(scale(0.06, 0.68), 0.68)
  assert.equal(scale(0.12, 0.68), 0.86)
  assert.equal(scale(0.19, 0.86), 0.86)
  assert.equal(scale(0.19), 1)
  assert.equal(scale(0.8), 1.16)
  assert.equal(scale(0.5, 1.16), 1.16)
  assert.equal(scale(0.39, 1.16), 1)
})
test('a reflection window excludes unseen pixels and preserves the full projection', () => {
  const window = new ReflectionWindow()
  const vp = new Matrix4()
  const rect = patch(0.5, 0, 0.4, 0.7, -0.4)
  window.add(rect, vp)
  assert.ok(window.fit(720, 405))
  const { x, y, z: w, w: h } = window.scissor
  assert.ok(w < 245 && h < 72)
  const min = new Vector3((2 * x) / 720 - 1, (2 * y) / 405 - 1, 1).applyMatrix4(window.crop)
  const max = new Vector3((2 * (x + w)) / 720 - 1, (2 * (y + h)) / 405 - 1, 1).applyMatrix4(window.crop)
  assert.ok(min.distanceTo(new Vector3(-1, -1, 1)) < 1e-10)
  assert.ok(max.distanceTo(new Vector3(1, 1, 1)) < 1e-10)
  assert.ok(vp.equals(new Matrix4()))
  window.reset()
  assert.equal(window.fit(720, 405), false)
  assert.deepEqual(window.scissor.toArray(), [0, 0, 720, 405])
  assert.ok(window.crop.equals(new Matrix4()))
})
test('frustum-straddling wet floors retain a margin for waves in portrait and landscape', () => {
  const rng = random(88552),
    cam = new PerspectiveCamera()
  const window = new ReflectionWindow(),
    vp = new Matrix4(),
    sample = new Vector4()
  let samples = 0,
    reduced = 0
  for (let i = 0; i < 240; i++) {
    const width = i % 2 ? 421 : 790,
      height = i % 2 ? 799 : 341
    cam.aspect = width / height
    cam.fov = 35 + 65 * rng()
    cam.position.set(rng() * 12 - 6, -0.031 - rng() * 7, rng() * 12 - 6)
    cam.rotation.set(rng() * 2.2 - 0.5, rng() * 2 * Math.PI, (rng() - 0.5) * 0.8, 'YXZ')
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
    vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
    const surfaces = [patch(1, -1, 10, 24), patch(-3, 4, 8, 2), patch(5, 0.1, 3, 11, -0.013)]
    window.reset()
    for (const bounds of surfaces) window.add(bounds, vp)
    if (window.fit(width, height)) reduced++
    const { x, y, z: w, w: h } = window.scissor
    for (const box of surfaces) {
      for (let j = 0; j < 90; j++) {
        const point = new Vector3(rng(), rng(), rng()).multiply(box.getSize(new Vector3())).add(box.min)
        sample.set(point.x, point.y, point.z, 1).applyMatrix4(vp)
        if (sample.w <= 0) continue
        const u = 0.5 + (0.5 * sample.x) / sample.w,
          v = 0.5 + (0.5 * sample.y) / sample.w
        if (u < 0 || u > 1 || v < 0 || v > 1) continue
        samples++
        assert.ok(x <= width * Math.max(0, u - 0.05) && y <= height * Math.max(0, v - 0.05))
        assert.ok(x + w >= width * Math.min(1, u + 0.05) && y + h >= height * Math.min(1, v + 0.05))
      }
    }
  }
  assert.ok(samples > 5000)
  assert.ok(reduced > 100)
})
