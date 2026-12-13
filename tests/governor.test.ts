import test from 'node:test'
import assert from 'node:assert/strict'
import { Governor, type Adjustment } from '../src/engine/governor'

function feed(g: Governor, a: Adjustment, dt: number, frames: number) {
  for (let i = 0; i < frames; i++) a = g.sample(dt, a.scale, a.quality) ?? a
  return a
}
test('adaptive resolution ignores wakeup gaps, isolated hitches and 30 Hz touch playback', () => {
  const g = new Governor(true)
  g.reset()
  const init: Adjustment = { quality: 'compact', scale: 1 }
  for (const dt of [0, 0.001, 4, NaN]) assert.equal(g.sample(dt, 1, 'compact'), undefined)
  assert.deepEqual(feed(g, init, 1 / 30, 260), init)
  const desktop = new Governor(false)
  const high: Adjustment = { quality: 'high', scale: 1 }
  feed(desktop, high, 1 / 60, 30)
  desktop.sample(0.24, 1, 'high')
  assert.deepEqual(feed(desktop, high, 1 / 60, 200), high)
})
test('a refresh cap keeps detail while genuine fill pressure reduces resolution', () => {
  const g = new Governor(true)
  const capped = feed(g, { quality: 'compact', scale: 1 }, 0.043, 510)
  assert.ok(capped.scale >= 0.92)
  // Dropping pixels helps on a fill-limited device. Keep adjusting until
  // its average falls below the slow-frame threshold.
  g.reset()
  let state: Adjustment = { quality: 'compact', scale: 1 }
  for (let i = 0; i < 380; i++) state = feed(g, state, 0.012 + 0.053 * state.scale * state.scale, 1)
  assert.ok(state.scale < 0.78 && state.scale > 0.55)
})
test('sustained slow frames lower expensive passes and recover resolution gradually', () => {
  const g = new Governor(false)
  const start: Adjustment = { quality: 'high', scale: 1 }
  const reduced = feed(g, start, 1 / 19, 37)
  assert.equal(reduced.quality, 'high')
  assert.ok(reduced.scale < 1)
  const minimum = feed(g, reduced, 1 / 8, 330)
  assert.deepEqual(minimum, { quality: 'compact', scale: 0.55 })
  const brief = feed(g, minimum, 1 / 60, 125)
  assert.equal(brief.scale, 0.55)
  assert.equal(feed(g, brief, 1 / 60, 2500).scale, 1)
})
