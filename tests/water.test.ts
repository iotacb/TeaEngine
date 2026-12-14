import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { BufferAttribute, BufferGeometry } from 'three'
import { WaterField } from '../src/engine/water'
import { WaterSurface, type WaterOptions } from '../src/engine/water-surface'
import { WaterfallGeometry } from '../src/engine/waterfall-geometry'
import { terrainGrids, waterTerrain } from '../src/engine/water-terrain'
import { Walker, CollisionMap } from '../src/engine/walk'
import { FX, Kind, type Chunk, type WorldData, type V3 } from '../src/engine/types'

const level: WorldData = JSON.parse(readFileSync('public/meridian/world.json', 'utf8'))
const pond: WaterOptions = { center: [0, 0, 0], size: [4, 3], resolution: 48, speed: 2, damping: 2 }

test('impulses conserve the mean level, spread at fixed steps and dissipate', () => {
  const a = new WaterSurface(pond),
    b = new WaterSurface(pond)
  for (const body of [a, b]) {
    body.disturb(0, 0)
    body.disturb(-1.98, 0.5)
  }
  a.advance(1 / 60)
  assert.ok(a.heightAt(0, 0)! < 0)
  assert.equal(a.heightAt(0.5, 0), 0)
  for (let i = 1; i < 15; i++) a.advance(1 / 60)
  for (let i = 0; i < 3; i++) b.advance(1 / 12)
  assert.deepEqual(a.cells, b.cells)
  assert.ok(Math.abs(a.heightAt(0.5, 0)!) > 0.0001)
  const heights = () => a.cells.filter((_, i) => i % 4 === 0)
  assert.ok(Math.abs(heights().reduce((s, h) => s + h, 0)) < 1e-5)
  for (let i = 0; i < 100; i++) a.advance(0.1)
  assert.ok(heights().every(h => Math.abs(h) < 0.00001))
  const settled = a.revision
  a.advance(0.1)
  assert.equal(a.revision, settled)
  a.disturb(0, 0)
  a.advance(1 / 60)
  assert.ok(a.heightAt(0, 0)! < 0)
})

test('solid cells block waves and foot contacts reach only the correct basin', () => {
  const field = new WaterField({ ...level, receivers: [] }, { data: [], width: 0, height: 0 })
  const a = field.add({ ...pond, depth: 0.2, contains: x => Math.abs(x) > 0.15 })
  assert.equal(field.disturb([0, 0, 0]), 0)
  assert.equal(field.disturb([-1, 0.5, 0]), 0)
  assert.equal(field.disturb([-1, -0.5, 0]), 0)
  assert.equal(field.disturb([-1, -0.2, 0]), 1)
  assert.equal(a.heightAt(0, 0), undefined)
  for (let i = 0; i < 10; i++) field.advance(0.1)
  assert.notEqual(a.heightAt(-0.5, 0), 0)
  assert.equal(a.heightAt(0.5, 0), 0)
  field.clear()
  assert.equal(a.heightAt(-0.5, 0), 0)
  assert.equal(a.foamAt(-1, 0), 0)
  assert.equal(field.remove(a), true)
  assert.equal(field.wetness([-1, 0, 0]), 0)
})

test('a moving ocean keeps foam and swell in world space, including across direction changes', () => {
  const sea = new WaterSurface({ ...pond, ocean: true, swell: 0.3 })
  sea.wake(0, 0, 4, 0, 0.4, 0.1)
  sea.advance(0.1)
  const foam = sea.foamAt(0, 0),
    h = sea.heightAt(0, 0)!
  assert.ok(foam > 0)
  for (const [x, z] of [
    [0.5, 0.35],
    [-0.5, -0.25],
  ]) {
    sea.follow(x, z)
    assert.ok(Math.abs(sea.foamAt(0, 0) - foam) < 1e-6)
    assert.ok(Math.abs(sea.heightAt(0, 0)! - h) < 1e-6)
  }
  const before = sea.time
  sea.advance(0)
  assert.equal(sea.time, before)
  sea.advance(0.1)
  assert.ok(sea.foamAt(0, 0) < foam)
  sea.follow(200, 200)
  assert.equal(sea.foamAt(200, 200), 0)
  assert.ok(Number.isFinite(sea.heightAt(0, 0)))
  assert.equal(sea.disturb(0, 0), false)
})

test('one swell period does not repeat the sea or lake and the height stays bounded', () => {
  for (const ocean of [true, false]) {
    const span = ocean ? 44 : 19
    const body = new WaterSurface({
      center: [0, 0, 0],
      size: [span, span],
      resolution: 188,
      ocean,
      swell: ocean ? 0.17 : 0.053,
    })
    assert.equal(body.lastWash, undefined)
    const sample = () => {
      const heights = []
      for (let i = -12; i <= 12; i++)
        for (let j = -12; j <= 12; j++) heights.push(body.heightAt((i * span) / 26, (j * span) / 26)! / body.swell)
      return heights
    }
    const a = sample()
    // At the period of the strongest wave, the others should have
    // rearranged most of the crests without flattening the surface.
    const k = Math.hypot(body.waves[0], body.waves[1])
    body.prime((2 * Math.PI) / Math.sqrt(9.81 * k))
    const b = sample()
    const dot = (x: number[], y: number[]) => x.reduce((s, h, i) => s + h * y[i], 0) / x.length
    for (const heights of [a, b]) {
      assert.ok(heights.every(h => Math.abs(h) <= 1))
      assert.ok(dot(heights, heights) > 0.075)
    }
    assert.ok(dot(a, b) / Math.sqrt(dot(a, a) * dot(b, b)) < 0.45)
  }
})

test('a moving hull raises a crest ahead of contact, leaves a trough and conserves water', () => {
  const peaks = []
  for (const hz of [12, 30, 60, 120]) {
    const sea = new WaterSurface({
      center: [0, 0, 0],
      size: [28, 28],
      ocean: true,
      resolution: 164,
      speed: 2.85,
      damping: 0.73,
    })
    for (let i = 1; i <= hz; i++) {
      sea.push([-4 + (4 * i) / hz, -0.4, 0], [4, 0], [2, 0], 0.72, 1 / hz)
      sea.advance(1 / hz)
    }
    const crest = sea.heightAt(0.1, 0)!
    peaks.push(crest)
    assert.ok(crest > 0.095 && sea.heightAt(-0.5, 0)! < 0)
    assert.ok(sea.foamAt(0.1, 0) > 0.4 && sea.spray!.count > 0)
    assert.equal(sea.ringCount, 0)
    const sum = sea.cells.reduce((s, v, i) => (i % 4 === 0 ? s + v : s), 0)
    assert.ok(Math.abs(sum) < 1e-4)
    sea.prime(1.2)
    assert.equal(sea.spray!.count, 0)
    assert.ok(sea.foamAt(0.1, 0) > 0)
  }
  assert.ok(Math.max(...peaks) - Math.min(...peaks) < 0.045)
})

test('dry, stationary and separating faces do not push water or leave spray behind', () => {
  const basin = new WaterSurface(pond)
  basin.push([0, 0.05, 0], [4, 0], [1, 0], 0.5, 0.1)
  basin.push([0, -0.3, 0], [0, 0], [1, 0], 0.5, 0.1)
  basin.push([0, -0.3, 0], [-4, 0], [1, 0], 0.5, 0.1)
  basin.push([0, -0.3, 0], [4, 0], [0, 0], 0.5, 0.1)
  assert.equal(basin.revision, 0)
  assert.ok(!basin.spray?.count)
  basin.push([0, -0.3, 0], [4, 0], [1, 0], 0.5, 0.1)
  assert.ok(basin.heightAt(0.17, 0)! > 0)
  assert.ok(basin.spray)
  basin.clear()
  assert.equal(basin.spray.count, 0)
  assert.equal(basin.heightAt(0.17, 0), 0)
  assert.equal(basin.foamAt(0.17, 0), 0)
})

test('continuous propeller wash can be scaled without triggering point splash rings', () => {
  const sea = new WaterSurface({ ...pond, ocean: true })
  const wash = (strength?: number) => {
    sea.clear()
    sea.wake(0, 0, 5, 0, 0.5, 1 / 12, strength)
    assert.equal(sea.ringCount, 0)
    return sea.foamAt(0, 0)
  }
  const full = wash()
  assert.ok(full > 0.2)
  assert.ok(Math.abs(wash(0.4) - full * 0.4) < 1e-6)
  assert.equal(wash(0), 0)
})

test('surf advances and retreats over the same beach as the ocean grid moves', () => {
  const seabed = (_x: number, z: number) => 0.22 * z
  const options = { ...pond, ocean: true, swell: 0.28, direction: Math.PI * 0.5, seabed }
  const sea = new WaterSurface(options)
  let dry = 0,
    wet = 0
  for (let i = 0; i < 60; i++) {
    sea.advance(0.1)
    if (sea.contains(0, 0.15)) wet++
    else dry++
    assert.equal(sea.heightAt(0, 3), undefined)
    assert.ok(sea.contains(0, -2))
  }
  assert.ok(dry > 0 && wet > 0)
  assert.equal(sea.disturb(0, 1.48), false)
  sea.follow(0, 0.5)
  const reference = new WaterSurface({ ...options, center: [0, 0, 0.5] })
  assert.deepEqual(sea.cells, reference.cells)
  assert.throws(() => new WaterSurface({ ...pond, seabed }))
})

test('stranded foam stays on the same dry sand, including across grid moves, pauses and resets', () => {
  const options = {
    ...pond,
    ocean: true,
    swell: 0.28,
    direction: Math.PI / 2,
    seabed: (_x: number, z: number) => 0.22 * z,
  }
  const sea = new WaterSurface(options)
  const stamps = sea.lastWash!
  const lastAt = (x: number, z: number) =>
    stamps[Math.round((x - sea.minX) / sea.dx) + sea.columns * Math.round((z - sea.minZ) / sea.dz)]
  sea.prime(0.75)
  const stamp = lastAt(0, 0)
  assert.ok(stamp > 0 && stamp < sea.time)
  assert.ok(lastAt(0, 1.5) < 0, 'Unvisited sand should have no foam')
  assert.equal(sea.heightAt(0, 0), undefined)
  assert.equal(sea.foamAt(0, 0), 0)
  const frames = new WaterSurface(options)
  for (let i = 0; i < 45; i++) frames.advance(1 / 60)
  assert.deepEqual(frames.lastWash, stamps)
  const revision = sea.washRevision
  sea.advance(0)
  assert.equal(sea.washRevision, revision)
  sea.follow(0.5, -0.25)
  sea.follow(-0.5, 0.25)
  sea.prime(0.5)
  assert.equal(lastAt(0, 0), stamp, 'A dry patch must age without being refreshed')
  sea.prime(0.5)
  assert.ok(lastAt(0, 0) > stamp, 'The returning wave washes over the previous mark')
  sea.follow(10, 0)
  assert.ok(stamps.every(t => t < 0))
  sea.prime(1)
  assert.ok(stamps.some(t => t > 0))
  sea.clear()
  assert.ok(stamps.every(t => t < 0))
})

test('point contacts add bounded rings which expire and reset independently of rain', () => {
  const surface = new WaterSurface(pond)
  surface.advance(0.12, 1)
  assert.equal(surface.ringCount, 0)
  for (let i = 0; i < 9; i++) surface.disturb(i / 10, 0)
  assert.equal(surface.ringCount, 8)
  assert.ok(Math.abs(surface.rings[0] - 0.1) < 1e-6)
  surface.prime(2.4)
  assert.equal(surface.ringCount, 0)
  surface.disturb(0.5, 0)
  surface.clear()
  assert.equal(surface.ringCount, 0)
})

test('rain respects shelter and arriving water excites the receiving surface', () => {
  const dry = new WaterSurface(pond),
    wet = new WaterSurface(pond)
  const fall = new WaterSurface({ ...pond, waterfalls: [{ lip: [0, 2, -1], width: 0.5, velocity: [0, 1] }] })
  for (let i = 0; i < 10; i++) {
    dry.advance(0.1, 1, () => false)
    wet.advance(0.1, 1)
    fall.advance(0.1)
  }
  assert.equal(dry.heightAt(0, 0), 0)
  assert.notEqual(wet.heightAt(0, 0), 0)
  assert.ok(fall.falls[0].delivered > 0)
  assert.ok(fall.foamAt(0, -0.36) > 0)
  assert.notEqual(fall.heightAt(0, 0.5), 0)
  assert.throws(() => new WaterSurface({ ...pond, resolution: 10000 }))
  assert.throws(() => new WaterSurface({ ...pond, speed: Infinity }))
})

test('waterfall volume travels under gravity, then drains when its supply stops', () => {
  const lake = new WaterSurface({
    ...pond,
    waterfalls: [{ lip: [0, 2, -1], width: 0.72, velocity: [0, 1.3], flow: 0.38 }],
  })
  const fall = lake.falls[0]
  lake.prime(0.35)
  assert.ok(fall.volume > 0.12 && fall.volume < 0.14)
  assert.equal(fall.delivered, 0)
  assert.equal(lake.foamAt(0, 0), 0)
  const mesh = new WaterfallGeometry(fall)
  mesh.update()
  assert.ok(mesh.spray.instanceCount < fall.count / 4, 'Dense water should not be redrawn as individual spray')
  const positions = mesh.getAttribute('position'),
    ids = mesh.index!
  const closed = new Map<number, number>()
  const x = (i: number) => positions.getX(i),
    y = (i: number) => positions.getY(i),
    z = (i: number) => positions.getZ(i)
  let volume = 0
  for (let i = 0; i < mesh.drawRange.count; i += 3) {
    const a = ids.getX(i),
      b = ids.getX(i + 1),
      c = ids.getX(i + 2)
    for (const [j, k] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const key = Math.min(j, k) * 65536 + Math.max(j, k)
      closed.set(key, (closed.get(key) ?? 0) + (j < k ? 1 : -1))
    }
    volume +=
      x(a) * (y(b) * z(c) - z(b) * y(c)) + y(a) * (z(b) * x(c) - x(b) * z(c)) + z(a) * (x(b) * y(c) - y(b) * x(c))
  }
  assert.ok(volume / 6 > 0.025, 'A solid stream must enclose positive volume')
  assert.ok(
    [...closed.values()].every(n => n === 0),
    'Every mesh edge has a matching reverse edge',
  )
  lake.prime(0.65)
  mesh.update()
  assert.ok(fall.delivered > 0 && mesh.spray.instanceCount > 0, 'Impacts on the basin should throw up spray')
  const emitted = fall.emitted
  fall.flow = 0
  lake.prime(1.25)
  mesh.update()
  assert.equal(mesh.drawRange.count, 0)
  lake.prime(2)
  mesh.update()
  assert.equal(mesh.spray.instanceCount, 0)
  assert.equal(fall.emitted, emitted)
  assert.equal(fall.volume, 0)
  assert.equal(fall.delivered, emitted)
  assert.ok(lake.foamAt(0, -0.1) > 0)
  assert.throws(() => {
    fall.flow = -1
  }, RangeError)
  mesh.dispose()
  mesh.spray.dispose()
})

test('the reconstructed current turns downwards and accelerates as the stream falls', () => {
  const lake = new WaterSurface({
    ...pond,
    waterfalls: [{ lip: [0, 2, -1], width: 0.72, velocity: [0, 1.3], flow: 0.38 }],
  })
  lake.prime(0.53)
  const mesh = new WaterfallGeometry(lake.falls[0])
  mesh.update()
  const points = mesh.getAttribute('position')
  const velocity = mesh.getAttribute('aVelocity')
  const lip: number[] = [],
    drop: number[] = []
  for (const i of new Set(mesh.index!.array.slice(0, mesh.drawRange.count))) {
    const vx = velocity.getX(i),
      vy = velocity.getY(i),
      vz = velocity.getZ(i)
    assert.ok(Number.isFinite(vx + vy + vz))
    if (points.getY(i) > 2) lip.push(vy)
    if (points.getY(i) < 1.5) drop.push(vy)
  }
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length
  assert.ok(mean(lip) < 0 && mean(drop) < mean(lip) - 1)
  mesh.dispose()
  mesh.spray.dispose()
})

test('a primed waterfall reconstructs the same stream as regular draws and forgets it on reset', () => {
  const lake = new WaterSurface({
    ...pond,
    waterfalls: [{ lip: [0, 2, -1], width: 0.95, velocity: [0, 1.3], flow: 0.48 }],
  })
  const fall = lake.falls[0]
  const mesh = new WaterfallGeometry(fall)
  for (let i = 0; i < 12; i++) {
    lake.advance(1 / 30)
    mesh.update()
  }
  const count = mesh.drawRange.count
  assert.ok(count > 0)
  const points = mesh.getAttribute('position')
  const vertices = Math.max(...mesh.index!.array.slice(0, count)) + 1
  const streamed = points.array.slice(0, 3 * vertices)
  lake.clear()
  lake.prime(0.4)
  mesh.update()
  assert.equal(mesh.drawRange.count, count)
  // Sparse filtering drops tiny contributions to cells between draws.
  assert.ok(streamed.every((v, i) => Math.abs(v - points.array[i]) < fall.spacing * 0.05))
  const version = mesh.index!.version
  mesh.update()
  assert.equal(mesh.index!.version, version)
  lake.clear()
  mesh.update()
  assert.equal(mesh.drawRange.count, 0)
  assert.equal(mesh.spray.instanceCount, 0)
  mesh.dispose()
  mesh.spray.dispose()
})

test('the impact current transports foam beyond the landing footprint and stops on reset', () => {
  const lake = new WaterSurface({
    ...pond,
    waterfalls: [{ lip: [0, 1.25, -1], width: 0.68, velocity: [0, 1.48], flow: 0.91 }],
  })
  lake.prime(2.5)
  const fall = lake.falls[0]
  assert.ok(fall.plume.energy > 0)
  assert.ok(lake.foamAt(0, 0.62) > 0.025)
  lake.clear()
  assert.equal(fall.plume.energy, 0)
  assert.equal(lake.foamAt(0, 0.62), 0)
})

test('rock contact uses packed static triangles and the same heights for shading and physics', () => {
  const world: WorldData = { ...level, encoding: { origin: [-2, 1, -1], units: [4, 2, 4], texels: [1, 1] } }
  const geometry = new BufferGeometry()
  // A sloping bed under a horizontal triangle, both in packed coordinates.
  geometry.setAttribute(
    'position',
    new BufferAttribute(new Int16Array([0, 0, 0, 8, 4, 0, 0, 0, 8, 0, 6, 0, 8, 6, 0, 0, 6, 8]), 3),
  )
  geometry.setIndex([0, 1, 2, 3, 4, 5])
  const part: Chunk = {
    ...level.chunks[0],
    bounds: [-2, 1, -1, 0, 4, 1],
    kind: Kind.solid,
    model: undefined,
    start: 0,
    length: 3,
  }
  const top = { ...part, start: 3 }
  const bounds = part.bounds
  const pieces = [part, { ...top, model: 'actor' }, { ...top, kind: Kind.glass }].map(part => ({ part, geometry }))
  const bed = waterTerrain({ world, pieces }, bounds, 0.25)
  assert.equal(bed(-1.625, -0.75), 1.375)
  assert.equal(bed(-0.25, 0.75), 1)
  const grid = terrainGrids.get(bed)!
  assert.equal(grid.heights[grid.nx + 2], bed(-1.5, -0.75))
  const roof = waterTerrain({ world, pieces: [...pieces, { part: top, geometry }] }, bounds, 0.25)
  assert.equal(roof(-1.5, -0.75), 4)
  geometry.dispose()
})

test('a rock diverts parcels and the reconstructed stream stays above its surface', () => {
  const bed = (x: number, z: number) => Math.max(-1, 1.56 - 3 * (x * x + (z + 0.38) ** 2))
  const lake = new WaterSurface({
    ...pond,
    waterfalls: [{ lip: [0, 2, -1], width: 1, velocity: [0, 1.3], flow: 0.5, bed }],
  })
  const fall = lake.falls[0]
  lake.prime(2)
  assert.ok(fall.collisions > 0 && fall.delivered > 0)
  assert.ok(Math.abs(fall.volume + fall.delivered + fall.escaped - fall.emitted) < 1e-8)
  const mesh = new WaterfallGeometry(fall)
  mesh.update()
  const a = mesh.getAttribute('position')
  for (let i = 0; i < mesh.drawRange.count; i++) {
    const k = mesh.index!.getX(i)
    assert.ok(a.getY(k) + 0.00001 >= bed(a.getX(k), a.getZ(k)))
  }
  for (let i = 0; i < fall.count * 8; i += 8) {
    const p = fall.particles
    assert.ok(p[i + 1] >= bed(p[i], p[i + 2]))
  }
  lake.clear()
  assert.equal(fall.count, 0)
  assert.equal(fall.emitted, 0)
  mesh.dispose()
  mesh.spray.dispose()
})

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
