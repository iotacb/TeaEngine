import test from 'node:test'
import assert from 'node:assert/strict'
import { FrameMeter } from '../src/engine/profile'

test('frame rates use elapsed playback time and frame percentiles use ordered intervals', () => {
  const meter = new FrameMeter()
  const stats = { quality: 'high' as const, resolution: [1920, 1080], calls: 60, triangles: 22000, hdr: true }
  for (const ms of [0, NaN, -1, Infinity]) meter.add(ms, stats)
  assert.throws(() => meter.finish(), /No frame/)
  meter.add(100, stats)
  meter.add(20, stats)
  for (let i = 0; i < 18; i++) meter.add(10, { ...stats, calls: 40 })
  const report = meter.finish()
  assert.equal(report.frames, 20)
  assert.equal(report.fps, 66.67)
  assert.equal(report.averageCalls, 42)
  assert.equal(report.p95Ms, 20)
  meter.clear()
  assert.equal(meter.count, 0)
})
