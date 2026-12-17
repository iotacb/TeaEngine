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
import { MaterialFinishes } from '../src/engine/finishes'
import { WaterField } from '../src/engine/water'
import { validateWorld } from '../tools/pack'

test('named finish edits are atomic, resettable and shared by wetness queries', () => {
  const world = {
    finishes: [{ name: 'Deck', wetness: 0.24, puddles: 0, clearcoat: 0.4 }],
    receivers: [{ bounds: [-1, -0.01, -1, 1, 0.01, 1], plane: 0, spaces: 1, wet: 1, fx: 1, finish: 1 }],
  } satisfies Pick<WorldData, 'receivers' | 'finishes'>
  let changes = 0
  const finishes = new MaterialFinishes(world.finishes, () => changes++)
  const water = new WaterField(world, { data: [125, 128, 100, 255], width: 1, height: 1 }, finishes)
  assert.deepEqual(finishes.names, ['Deck'])
  assert.equal(water.wetness([0, 0, 0]), 0.24)
  assert.equal(water.wetness([1.5, 0, 0]), 0)
  const before = finishes.texture.version
  assert.throws(() => finishes.set('Deck', { ior: 0.8, wetness: 0.75 }), /ior/)
  assert.throws(() => finishes.set('Deck', { thickness: NaN }), /thickness/)
  assert.throws(() => finishes.get('Walls'), /Unknown finish/)
  assert.equal(finishes.get('Deck').wetness, 0.24)
  assert.equal(finishes.texture.version, before)
  finishes.set('Deck', { wetness: 0.8, puddles: 1 })
  assert.equal(finishes.get('Deck').clearcoat, 0.4)
  assert.equal(water.wetness([0, 0, 0]), 1)
  assert.equal(world.finishes![0].wetness, 0.24)
  finishes.reset('Deck')
  assert.equal(water.wetness([0, 0, 0]), 0.24)
  assert.equal(changes, 2)
  assert.equal(finishes.texture.version, before + 2)
  assert.throws(() => finishes.set('Deck', { tint: 0.5 }), /tint/)
  assert.throws(() => finishes.set('Deck', { tint: 0x1000000 }), /tint/)
  assert.equal(finishes.texture.image.data?.[20 + 18], 0xffffff)
  finishes.set('Deck', { metalness: 0.65, tint: 0xa0e0dd })
  assert.equal(finishes.texture.image.data?.[20 + 18], 0xa0e0dd)
  finishes.set('Deck', { metalness: undefined })
  assert.equal('metalness' in finishes.get('Deck'), false)
  assert.equal(finishes.texture.image.data?.[20 + 17], -1)
  water.exposedAt = x => x > 0
  water.rainWetness = 0.34
  assert.equal(water.wetness([-0.5, 0, 0]), 0.24)
  assert.equal(water.wetness([0.5, 0, 0]), 0.34)
  finishes.texture.dispose()
})

test('finish validation catches conflicting names, nonphysical fields and missing mask layers', () => {
  const world = new World(JSON.parse(readFileSync('public/meridian/world.json', 'utf8')).config)
  const one = material(0, 0xe9f1fb, 1, { finish: { name: 'Light', clearcoat: 0.6, ior: 1.55 } })
  const two = material(0, 0xa8485b, 1, { finish: { ior: 1.55, name: 'Light', clearcoat: 0.6 } })
  world.floor(one, [1, 0, 0], 2, 2)
  world.floor(two, [-1, 0, 0], 2, 2)
  const library = { files: ['test'], relief: [], masks: [0] }
  assert.doesNotThrow(() => validateWorld(world, library))
  assert.throws(() => validateWorld(world, { ...library, masks: [1] }), /mask layer/)
  assert.throws(() => validateWorld(world, { ...library, masks: [0, 0] }), /mask layer/)
  two.finish!.anisotropy = 1.1
  assert.throws(() => validateWorld(world, library), /anisotropy/)
  two.finish!.anisotropy = 0.32
  assert.throws(() => validateWorld(world, library), /Conflicting settings/)
})

test('glTF ORM and independent wetness retain linear channels at both texture sizes', async () => {
  const folder = '.work/mask-check',
    m = new Materials(folder)
  const png = (r: number, g: number, b: number) =>
    sharp({ create: { width: 8, height: 8, channels: 3, background: { r, g, b } } })
      .png()
      .toBuffer()
  const orm = await png(159, 72, 221),
    wetMask = await png(94, 57, 38)
  const paint = await m.add('porcelain', 0xfedede, { orm, wetMask, wetMaskChannel: 'green' })
  assert.equal(paint.metal, 1)
  assert.deepEqual(m.library.masks, [0])
  assert.deepEqual(m.library.relief, [0])
  for (const suffix of ['', '-sm']) {
    const pixel = async (type: string) =>
      sharp(folder + '/porcelain-' + type + suffix + '.webp')
        .ensureAlpha()
        .raw()
        .toBuffer()
    const value = await pixel('mask')
    assert.deepEqual([...value.subarray(0, 4)], [159, 57, 221, 255])
    assert.ok(Math.abs((await pixel('n'))[3] - (128 + (72 * 120) / 255)) < 1)
  }
  await m.add('glaze', 0xfedede, {
    orm,
    occlusion: wetMask,
    occlusionChannel: 'blue',
    metalness: wetMask,
    metalnessChannel: 'red',
  })
  const overridden = await sharp(folder + '/glaze-mask.webp')
    .ensureAlpha()
    .raw()
    .toBuffer()
  assert.deepEqual([...overridden.subarray(0, 4)], [38, 255, 94, 255])
  await assert.rejects(m.add('rust-mask'), /simple surface/)
})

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
