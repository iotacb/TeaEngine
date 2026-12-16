import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import sharp from 'sharp'
import { Sensor } from '../src/engine/sensor'
import { WetFloor } from '../src/engine/wetness'
import { Vapour } from '../src/engine/vapour'
import type { WorldData } from '../src/engine/types'
import { material, reliefPatch, tilePanel, World } from '../src/engine/author'
import { Materials, heightSampler } from '../tools/materials'

test('independent roughness, normal convention and height survive both material libraries', async () => {
  const folder = '.work/surface-check'
  const sample = (r: number, g: number, b: number) =>
    sharp({ create: { width: 8, height: 8, channels: 3, background: { r, g, b } } })
      .png()
      .toBuffer()
  const m = new Materials(folder)
  const dir = await sample(96, 208, 255),
    height = await sample(192, 192, 192),
    packed = await sample(183, 63, 112)
  await m.add('scan', 0x886532, {
    height,
    normal: dir,
    normalY: 'down',
    roughness: packed,
    roughnessChannel: 'green',
  })
  assert.deepEqual(m.library.relief, [0])
  const heightAt = await heightSampler(height, 0.08)
  assert.ok(Math.abs(heightAt(0.23, 0.7) - 0.02) < 0.001)
  for (const suffix of ['', '-sm']) {
    const value = await sharp(folder + '/scan-n' + suffix + '.webp')
      .ensureAlpha()
      .raw()
      .toBuffer()
    for (const [k, v] of [96, 47, 192, 158].entries())
      assert.ok(Math.abs(value[k] - v) < 6, String(value.subarray(0, 4)))
  }
})
test('real chipped lips, grout depth, smooth displacement and an unchanged collision hull', () => {
  const w = new World({
    sun: { direction: [0, 1, 0], energy: [1, 1, 1], sky: [1, 1, 1] },
    shadow: { target: [0, 0, 0], width: 6, height: 6 },
    grid: { origin: [-2, 0, -2], size: [8, 4, 8], spacing: 1 },
    mirrors: [],
    lights: [],
    fog: [0, 0, 0],
    skyColor: [0, 0, 0],
  })
  const tile = material(0)
  tilePanel(w, {
    p: [0, 0, 0],
    u: [1, 0, 0],
    v: [0, 1, 0],
    count: [4, 4],
    face: tile,
    grout: material(1),
    core: material(2),
    radius: 0.004,
    depth: 0.013,
    damage: 1,
  })
  assert.ok(w.faces.some(f => f.mat.layer === 2))
  const points = w.faces.flatMap(f => f.p)
  assert.equal(Math.min(...points.map(p => p[2])), -0.013)
  assert.equal(Math.max(...points.map(p => p[2])), 0)
  assert.ok(w.faces.every(f => f.p.every(p => p.every(Number.isFinite))))
  reliefPatch(w, tile, {
    p: [0, 0, 0],
    u: [1, 0, 0],
    v: [0, 0, -1],
    cells: [10, 8],
    sample: (x, y) => 0.02 * x + 0.01 * y,
  })
  assert.ok(w.faces.at(-1)!.p[2][1] > 0.0299)
  assert.equal(w.colliders.length, 0)
  assert.throws(() =>
    tilePanel(w, { p: [0, 0, 0], u: [1, 0, 0], v: [1, 0, 0], count: [2, 2], face: tile, grout: tile }),
  )
})
test('a wet floor conserves litres on slopes, respects barriers, dries, drains and excludes roofs', () => {
  const floor = new WetFloor({
    bounds: [0, 0, 4, 4],
    cells: [16, 16],
    level: 2,
    elevation: (x, z) => (z > 2 && z < 2.5 ? null : -x * 0.025),
    evaporation: 0,
  })
  assert.ok(floor.pour(0.5, 0.8, 12))
  assert.equal(floor.pour(2, 2.38, 1), false)
  assert.equal(floor.depthAt(0.5, 0.8, 4), undefined)
  for (let i = 0; i < 5; i++) floor.advance(1)
  assert.ok(Math.abs(floor.litres - 12) < 0.0001)
  assert.ok(floor.depthAt(3.83, 0.8)! > 0)
  assert.equal(floor.depthAt(3.83, 3.8), 0)
  floor.evaporation = 2
  floor.advance(0.5)
  assert.ok(floor.litres < 12)
  const roof = new WetFloor({ bounds: [0, 0, 2, 2], cells: [16, 16], level: 0, rainRate: 1, evaporation: 0 })
  roof.advance(1, 1, x => x > 1)
  assert.ok(Math.abs(roof.litres - 2) < 0.00001)
  const sink = new WetFloor({ bounds: [0, 0, 1, 1], level: 0, cells: [3, 3], drain: () => 1000 })
  sink.pour(0.5, 0.5, 1)
  sink.advance(1)
  assert.equal(sink.litres, 0)
})
test('humidity rises, leaves condensation, dissipates and is independent of render cadence', () => {
  const cloud = () =>
    new Vapour({ bounds: [0, 0, 0, 2, 3, 2], cells: [14, 21, 14], lift: 1.55, drift: [0, 0.3, 0] })
  const a = cloud(),
    b = cloud()
  for (const v of [a, b]) v.burst([1, 0.6, 1], 0.54)
  for (let i = 0; i < 60; i++) a.advance(1 / 60)
  b.advance(0.5)
  b.advance(0.5)
  assert.deepEqual(a.texture.image.data, b.texture.image.data)
  assert.ok(a.densityAt([1, 1.4, 1]) > a.densityAt([1, 0.4, 1]))
  assert.equal(a.densityAt([8, 2, 4]), 0)
  const d = a.texture.image.data!
  assert.ok(d.some((v: number, i: number) => i % 2 === 1 && v > 0))
  const remaining = a.densityAt([1, 1.4, 1])
  for (let i = 0; i < 4; i++) a.advance(1)
  assert.ok(a.densityAt([1, 1.4, 1]) < remaining)
  a.clear()
  assert.ok(d.every((x: number) => x === 0))
  a.dispose()
  b.dispose()
})
test('relative EV follows the exposure triangle without changing legacy camera gain', () => {
  const s = new Sensor()
  s.iso = 800
  assert.equal(s.gain(), 1)
  s.enabled = true
  assert.ok(Math.abs(s.gain() - 2) < 1e-8)
  s.seconds /= 2
  assert.equal(s.gain(), 1)
  assert.ok(Math.abs(s.gain(8) - 0.25) < 1e-8)
  s.bias = 2
  assert.ok(Math.abs(s.gain(8) - 1) < 1e-8)
  s.iso = -1
  assert.throws(() => s.gain())
})
test('Foundry serves both halves of the declared lighting basis and its matching manifest', async () => {
  const w = JSON.parse(readFileSync('public/foundry/world.json', 'utf8')) as WorldData
  const lighting = JSON.parse(readFileSync('public/foundry/lighting.json', 'utf8'))
  const info = await sharp('public/foundry/map.webp').metadata()
  assert.equal(w.config.directional, true)
  assert.equal(w.config.hybrid, true)
  assert.equal(lighting.transport, w.transport)
  assert.equal(lighting.directional, true)
  assert.equal(info.height, 2 * w.atlas)
  assert.equal(info.width, w.atlas)
})
