import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DayClock, wrapHour, validateClock, daylight } from '../src/engine/clock'
import { WeatherSystem, isWeather, type Strike } from '../src/engine/weather'
import { Shelter } from '../src/engine/shelter'
import type { WorldData, V3 } from '../src/engine/types'
import { Environment } from '../src/engine/environment'
import { SkyAtlas, tiles } from '../src/engine/sky-atlas'
import type { Content, Lighting } from '../src/engine/load'
import { DataTexture, Data3DTexture, type WebGLRenderer } from 'three'

const gallery: WorldData = JSON.parse(readFileSync('public/meridian/world.json', 'utf8'))
const base = gallery.config
const sky = (x: number, y: number) => ({
  ...base,
  sun: { ...base.sun, direction: [x, y, 0.2] as V3 },
})
const config = {
  ...base,
  skies: {
    twilight: sky(-1, 0.1),
    noon: sky(0, 1),
    dawn: sky(1, 0.12),
    night: sky(0.4, 0.65),
    overcast: sky(-0.2, 0.3),
  },
  overcast: 'overcast',
  dayCycle: [
    { hour: 0, sky: 'night', night: 1 },
    { hour: 6.75, sky: 'dawn' },
    { hour: 12.5, sky: 'noon' },
    { hour: 17.5, sky: 'default' },
    { hour: 19.5, sky: 'twilight' },
  ],
}
const world: WorldData = { ...gallery, config }
function close(actual: number, expected: number, precision = 1e-8) {
  assert.ok(Math.abs(actual - expected) < precision, actual + ' vs ' + expected)
}
function similar(a: readonly number[], b: readonly number[], tolerance = 1e-8) {
  assert.equal(a.length, b.length)
  for (let i = 0; i < a.length; i++) close(a[i], b[i], tolerance)
}
test('preset stops reproduce the authored lighting, with finite continuous light across every day key', () => {
  const c = new DayClock(config)
  for (const [id, hour] of Object.entries({ default: 17.5, twilight: 19.5, noon: 12.5, dawn: 6.75, night: 0 })) {
    c.select(id)
    assert.equal(c.hour, hour)
    assert.equal(c.sky, id)
    if (id !== 'night') similar(c.energy, daylight(config, id).sun.energy)
  }
  for (const { hour } of c.keys) {
    const sample = (h: number) => {
      c.seek(h)
      return [
        ...c.energy,
        ...c.skyColor,
        ...c.direction,
        ...c.horizon,
        ...c.center,
        c.width,
        c.height,
        c.lamps,
        c.night,
      ]
    }
    similar(sample(hour - 1e-7), sample(hour + 1e-7), 0.000001)
  }
  c.seek(17.5 - 0.001)
  const before = c.direction[2]
  c.seek(17.5)
  const mid = c.direction[2]
  c.seek(17.5 + 0.001)
  assert.ok(Math.abs(mid - before) > 1e-5, 'the sun should not stall between afternoon keys')
  close(mid - before, c.direction[2] - mid, 2e-6)
  for (let i = 0; i < 1440; i++) {
    c.seek(i / 60)
    close(Math.hypot(...c.direction), 1)
    assert.ok(c.blend >= 0 && c.blend <= 1)
    assert.ok(c.night >= 0 && c.night <= 1)
  }
})
test('retargeting a smooth seek starts from the displayed light, takes the short route and stops the running clock', () => {
  const c = new DayClock(config)
  c.seek(23)
  c.seek(1, 2)
  assert.equal(c.destination, 1)
  c.advance(1)
  assert.equal(c.hour, 0)
  c.seek(18, 3)
  c.advance(1)
  const value = c.hour,
    sun = c.direction.slice()
  c.select('default', 2)
  assert.equal(c.hour, value)
  similar(c.direction, sun)
  c.advance(3)
  assert.equal(c.hour, 17.5)
  assert.equal(c.transitioning, false)
  c.run(120)
  c.advance(30)
  assert.equal(c.hour, 23.5)
  c.run(0)
  c.advance(40000)
  assert.equal(c.hour, 23.5)
  c.run(12)
  c.advance(1)
  close(c.hour, 1.5)
  c.select('noon', 1)
  c.advance(2)
  assert.equal(c.daySeconds, 0)
  assert.equal(c.sky, 'noon')
  assert.equal(c.hour, 12.5)
})
test('single-bake games get a clock, opposing directions never cancel, ticks are independent of frame rate', () => {
  const data: WorldData = JSON.parse(readFileSync('public/meridian/world.json', 'utf8'))
  const c = new DayClock(data.config)
  const noon = c.energy.slice()
  assert.equal(c.hour, 12)
  c.run(60)
  for (let i = 0; i < 720; i++) c.advance(1 / 24)
  close(Math.cos((c.hour / 12) * Math.PI), 1)
  assert.ok(c.energy[0] < noon[0] * 0.1 && c.night > 0.99)
  for (let i = 0; i < 1800; i++) c.advance(1 / 60)
  close(c.hour, 12)
  similar(c.energy, noon)
  const opposed = new DayClock({
    ...config,
    dayCycle: [
      { hour: 1, sky: 'default', direction: [1, 0, 0] },
      { hour: 13, sky: 'noon', direction: [-1, 0, 0] },
    ],
  })
  opposed.seek(7)
  close(Math.hypot(...opposed.direction), 1)
  opposed.seek(19)
  close(Math.hypot(...opposed.direction), 1)
})
test('invalid keys, names, time and speed are rejected without starting a broken cycle', () => {
  const c = new DayClock(config)
  for (const hour of [Infinity, NaN, -Infinity]) assert.throws(() => c.seek(hour))
  assert.equal(wrapHour(-0.5), 23.5)
  assert.equal(wrapHour(72), 0)
  assert.equal(wrapHour(-24), 0)
  assert.equal(wrapHour(48.5), 0.5)
  assert.throws(() => c.run(-1))
  assert.throws(() => c.select('__proto__'))
  assert.throws(() => c.select('overcast', 2))
  assert.throws(() => c.advance(-1))
  assert.equal(c.hour, 17.5)
  assert.throws(() => validateClock({ ...config, overcast: 'missing' }))
  for (const key of [
    { hour: 5 },
    { hour: 24 },
    { hour: 8, night: 2 },
    { hour: 8, sky: 'missing' },
    { hour: 8, direction: [0, 0, 0] as V3 },
    { hour: 9, direct: [1, NaN, 0] as V3 },
  ]) {
    assert.throws(() =>
      validateClock({
        ...config,
        dayCycle: [
          { hour: 5, sky: 'default' },
          { sky: 'noon', ...key },
        ],
      }),
    )
  }
})
test('gradual cloud and rain changes can be interrupted, retain moisture then dry in clear air', () => {
  const w = new WeatherSystem()
  assert.equal(isWeather('rain'), true)
  assert.equal(isWeather('constructor'), false)
  assert.throws(() => w.set('clear', -1))
  w.set('cloudy', 2)
  w.advance(1)
  close(w.clouds, 0.36)
  w.set('rain', 3)
  close(w.clouds, 0.36)
  for (let i = 0; i < 180; i++) w.advance(1 / 60)
  assert.equal(w.transitioning, false)
  close(w.rain, 0.63)
  const damp = w.wetness
  assert.ok(damp > 0 && damp < w.rain * 1.41)
  const drift = w.drift
  w.advance(0)
  assert.equal(w.drift, drift)
  w.set('clear', 2)
  w.advance(2)
  assert.ok(w.wetness > 0)
  assert.equal(w.rain, 0)
  w.advance(80)
  assert.equal(w.wetness, 0)
  w.set('rain', 0)
  const soaked = w.wetness
  w.advance(1)
  close(w.wetness, soaked)
  w.set('clear', 0)
  assert.equal(w.wetness, 0)
})
test('storm events are seeded, spaced, delayed by sound travel, and lightning can be disabled independently', () => {
  function storm(lightning: boolean) {
    const w = new WeatherSystem(3567)
    w.lightning = lightning
    const flashes: { time: number; strike: Readonly<Strike> }[] = [],
      sounds: typeof flashes = []
    let t = 0,
      max = 0
    w.onLightning = strike => flashes.push({ time: t, strike })
    w.onThunder = strike => sounds.push({ time: t, strike })
    w.set('thunderstorm', 0)
    for (let i = 1; i <= 3600; i++) {
      t = i / 60
      w.advance(1 / 60)
      max = Math.max(max, w.flash)
    }
    w.set('clear', 0)
    assert.equal(w.flash, 0)
    return { flashes, sounds, max }
  }
  const enabled = storm(true),
    disabled = storm(false)
  assert.ok(enabled.flashes.length >= 3 && enabled.max > 0.55)
  assert.deepEqual(enabled.sounds, disabled.sounds)
  assert.equal(disabled.flashes.length, 0)
  assert.equal(disabled.max, 0)
  assert.ok(enabled.sounds.length >= 3)
  for (const [i, s] of enabled.sounds.entries()) {
    const f = enabled.flashes[i]
    assert.equal(s.strike, f.strike)
    close(s.time - f.time, f.strike.distance / 343, 0.017)
    if (i > 0) assert.ok(f.time - enabled.flashes[i - 1].time >= 7.49)
  }
})
test('baked rain cover distinguishes a roof from open sky and rejects stale data', async () => {
  const payload = () => new Response(new Uint8Array(readFileSync('public/meridian/rain.tea')))
  const cover = await Shelter.decode(payload(), world)
  assert.equal(cover.openAt(0, 1, 0), false)
  assert.equal(cover.openAt(0, 15, 0), true)
  assert.equal(cover.exposure(0, 15, 0), 1)
  assert.equal(cover.heightAt(-90, 80), -Infinity)
  await assert.rejects(
    Shelter.decode(payload(), { ...world, shelter: { ...world.shelter!, key: '0000000000000000' } }),
    /Stale/,
  )
  cover.texture.dispose()
})

function light(id: string, code = 0): Lighting {
  return {
    id,
    settings: daylight(config, id),
    lightmap: new DataTexture(new Uint8Array(4 * 3 * 4).fill(code), 4, 3),
    probes: new Data3DTexture(new Uint8Array(3 * 3 * 4 * 4).fill(code), 3, 3, 4),
  }
}
test('atlas packs surface charts and probe slices within WebGL limits without crossing sky indices', () => {
  const layers = ['default', ...Object.keys(config.skies!)].map((id, i) => light(id, i + 1))
  assert.throws(() => tiles([1024, 1024, 1], 6, 2048, false))
  const atlas = new SkyAtlas(layers, 12, 8)
  for (let i = 0; i < layers.length; i++) {
    const { uv, xyz } = atlas.cells.get(layers[i].id)!
    for (const [image, offset, w, h, d] of [
      [atlas.lightmap.image, [uv.x, uv.y, 0], 4, 3, 1],
      [atlas.probes.image, xyz.toArray(), 3, 3, 4],
    ] as const) {
      const x = Math.round(offset[0] * image.width),
        y = Math.round(offset[1] * image.height),
        z = Math.round(offset[2] * ('depth' in image ? image.depth : 1))
      for (let slice = z; slice < z + d; slice++)
        for (let row = y; row < y + h; row++)
          for (let col = x; col < x + w; col++) {
            assert.equal(image.data![4 * ((slice * image.height + row) * image.width + col)], i + 1)
          }
    }
  }
  atlas.dispose()
})
const gpu = {
  capabilities: { maxTextureSize: 4096 },
  getContext: () => ({ getParameter: () => 256 }),
} as unknown as WebGLRenderer
test('time and weather share one staged atlas, compete only within their own channel and keep cloudy light continuous', async () => {
  let reads = 0
  const content = {
    world,
    lighting: light('default'),
    loadSky: async (id: string) => {
      reads++
      return light(id)
    },
  } as Content
  const env = new Environment(content, gpu)
  assert.equal(reads, 0)
  const outcomes = await Promise.all([
    env.setTime(23, 3),
    env.setWeather('rain', 2),
    env.setSky('noon', 2),
    env.setWeather('cloudy', 2),
  ])
  assert.deepEqual(outcomes, [false, false, true, true])
  env.advance(3)
  assert.equal(reads, Object.keys(config.skies!).length)
  assert.equal(env.clock.hour, 12.5)
  assert.equal(env.weather.preset, 'cloudy')
  await env.setWeather('rain', 0)
  for (const { hour } of env.clock.keys) {
    await env.setTime(hour - 0.00001)
    const a = env.uniforms.uSky.toArray()
    await env.setTime(hour + 0.00001)
    similar(a, env.uniforms.uSky.toArray(), 0.000001)
  }
  assert.equal(reads, Object.keys(config.skies!).length)
  env.dispose()
  await assert.rejects(env.setTime(1))
})
test('failed staging preserves live lighting, then a later request can retry', async () => {
  const original = light('default')
  let fail = true
  const content = {
    world,
    lighting: original,
    loadSky: async (id: string) => {
      if (fail && id === 'noon') throw Error('offline')
      return light(id)
    },
  } as Content
  const env = new Environment(content, gpu)
  await assert.rejects(env.setTime(2, 1), /offline/)
  assert.equal(content.lighting, original)
  assert.equal(env.clock.hour, 17.5)
  fail = false
  assert.equal(await env.setTime(2, 1), true)
  env.advance(1)
  assert.equal(env.clock.hour, 2)
  env.dispose()
})
