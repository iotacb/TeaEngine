import test from 'node:test'
import assert from 'node:assert/strict'
import { printSize } from '../src/engine/still'

test('the shutter uses its own pixel budget in both orientations', () => {
  assert.deepEqual(printSize(16 / 9, false, 8192), [2560, 1440])
  assert.deepEqual(printSize(9 / 16, false, 8192, 4096), [2160, 3840])
  assert.deepEqual(printSize(1, false, 8192), [1920, 1920])
  assert.deepEqual(printSize(1.5, true, 1024), [1024, 683])
  assert.deepEqual(printSize(390 / 844, true, 4096), [739, 1600])
  assert.deepEqual(printSize(844 / 390, true, 4096), [1600, 739])
  for (const mobile of [false, true])
    for (const a of [1, 1.52, 1.33, 1.85, 4, 0.65, 0.92, 0.33, 0.09]) {
      const [w, h] = printSize(a, mobile, 4096)
      assert.ok(w * h <= (mobile ? 1200000 : 3686400))
      assert.ok(Math.abs(w / h - a) <= Math.max(1, a) / h)
      assert.ok(Math.min(w, h) >= 1)
    }
})
test('unusable photo requests are rejected before allocating a framebuffer', () => {
  for (const n of [0, -5, Infinity, NaN]) {
    assert.throws(() => printSize(n, false, 4096))
    assert.throws(() => printSize(2, false, 4096, n))
  }
  assert.throws(() => printSize(2, false, 4096, 281.75))
})
