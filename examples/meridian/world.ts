import { World, material, tint, FX, Y, Z, TAU, random, type V3 } from '../../src/engine/author'

// World and materials for the Meridian gallery.
export const resources = { files: ['patina', 'plaster', 'concrete', 'tile'], relief: [1, 2, 3], weather: 'weather' }
const limestone = material(0, 0xffefd7, 2.2, { albedo: [0.67, 0.65, 0.6], density: 10 })
const plaster = material(1, 0xf2eee3, 5.6, { albedo: [0.5, 0.4, 0.3], density: 9 })
const slate = material(2, 0x354449, 2.3, { albedo: [0.23, 0.23, 0.21], density: 8, rough: 0.59 })
const rust = tint(plaster, 0xcc5830)
const gilt = material(0, 0xe7b15b, 1.3, { metal: 0.75, rough: 0.295 })
const enamel = material(0, 0x0d4049, 1, { metal: 0.38, rough: 0.29 })
const dark = tint(enamel, 0x241e1b)
const pearl = material(0, 0xffdf8e, 1, { fx: FX.glow, trace: false })
const pool = material(3, 0x2e7374, 2.9, { fx: FX.water, wet: 1, density: 12 })
const origin: V3 = [0, 0, 0]

/** Classical double arch with a gilded fillet under its inner edge. */
function arch(w: World) {
  const n = 28,
    r = 1.41,
    base = 3.1
  const p = (i: number, rad: number, z: number): V3 => [
    rad * Math.cos((i * Math.PI) / n),
    base + rad * Math.sin((i * Math.PI) / n),
    z,
  ]
  for (let i = 0; i < n; i++) {
    for (const z of [-0.26, 0.26]) {
      const a = p(i, r, z),
        b = p(i + 1, r, z)
      const face: V3[] = [b, a, [a[0], 5.05, z], [b[0], 5.05, z]]
      w.face(limestone, z < 0 ? face.reverse() : face)
      w.beam(gilt, p(i, r + 0.053, z), p(i + 1, r + 0.053, z), 0.023)
    }
    w.face(rust, [p(i, r, -0.26), p(i, r, 0.26), p(i + 1, r, 0.26), p(i + 1, r, -0.26)])
  }
}

function gallery(w: World) {
  const rng = random(803)
  w.collider([0, -0.17, 0], [14, 0.32, 18])
  w.floor(pool, [0, 0, 0], 6.8, 9.6)
  for (const s of [-1, 1]) {
    w.floor(slate, [s * 5.2, 0.06, 0], 3.6, 18)
    w.floor(slate, [0, 0.06, s * 6.9], 6.8, 4.2)
    w.collider([s * 5.2, -0.12, 0], [3.6, 0.36, 18])
    w.collider([0, -0.12, s * 6.9], [6.8, 0.36, 4.2])
    w.box(limestone, [s * 3.47, 0.012, 0], [0.14, 0.11, 9.6])
    w.box(limestone, [0, 0.012, s * 4.87], [7.08, 0.11, 0.14])
    w.box(gilt, [s * 3.61, 0.062, 0], [0.014, 0.009, 9.93])
    w.box(gilt, [0, 0.062, s * 4.965], [7.22, 0.009, 0.014])
    w.box(rust, [s * 7.2, 3.8, 0], [0.4, 8, 18], true)
    w.box(plaster, [0, 4.15, s * 9.15], [14.5, 8.5, 0.3], true)
    // The upper walls are punctured by a long skylight across the nave.
    w.box(limestone, [s * 4.65, 6.6, 0], [0.65, 3.11, 18])
    w.box(limestone, [s * 6, 7.99, 0], [2.5, 0.42, 18])
    for (let i = -3; i <= 3; i++) {
      const z = 3 * i
      w.at([s * 4.65, 0, z], 0, () => {
        w.rod(limestone, [0, 0.23, 0], [0, 2.9, 0], 0.255, 24, 0.212)
        w.box(limestone, [0, 0.17, 0], [0.71, 0.22, 0.71])
        w.rod(gilt, [0, 0.28, 0], [0, 0.32, 0], 0.284, 24)
        w.rod(gilt, [0, 2.84, 0], [0, 2.95, 0], 0.224, 24, 0.291)
        w.box(limestone, [0, 3.02, 0], [0.65, 0.16, 0.65])
        w.collider([0, 1.56, 0], [0.58, 3.12, 0.58])
        w.box(limestone, [0, 4.1, 0], [0.56, 2, 0.19])
      })
      if (i < 3) w.at([s * 4.65, 0, z + 1.5], Math.PI / 2, () => arch(w))
    }
    for (let i = 0; i < 42; i++) {
      const x = rng(-6.6, 6.6),
        z = s * rng(5.1, 8.65)
      w.floor(tint(gilt, 0x8c6938), [x, 0.061, z], 0.007, 0.085)
    }
  }
  for (let i = -4; i <= 4; i++) w.box(limestone, [0, 8.15, 2.2 * i], [10, 0.39, 0.2])
  // A bronze astronomical dial on the north wall.
  for (const z of [-8.97, 8.97]) {
    w.rod(dark, [0, 4, z], [0, 4, z * 0.991], 3.33, 80)
    for (const r of [2.4, 2.68, 3.18, 3.31]) w.ring(gilt, [0, 4, z * 0.989], Z, r, 0.019, 88)
    for (let i = 0; i < 72; i++) {
      w.at(
        [0, 4, z * 0.988],
        0,
        () => {
          const h = i % 6 === 0 ? 0.34 : 0.105
          w.box(gilt, [0, 3.11 - h / 2, 0], [0.025, h, 0.023])
          if (i % 3 === 0) w.beam(enamel, [0, 0.4, 0], [0, 2.31, 0], 0.08)
        },
        0,
        (TAU * i) / 72,
      )
    }
    w.ellipsoid(gilt, [0, 4, z * 0.985], [0.45, 0.45, 0.16], 28, 16)
  }
  // Turned pedestal. The central pool is shallow enough to wade through.
  const tiers: [number, number, number, number][] = [
    [0, 0.14, 1.4, 1.4],
    [0.14, 0.17, 1.35, 1.35],
    [0.17, 0.23, 1.28, 1.28],
    [0.23, 0.39, 1.12, 0.75],
    [0.39, 0.51, 0.75, 0.75],
    [0.51, 0.59, 0.56, 0.52],
    [0.59, 0.66, 0.54, 0.54],
    [0.66, 0.74, 0.28, 0.22],
  ]
  tiers.forEach(([a, b, r, t], i) => w.rod(i % 2 ? gilt : enamel, [0, a, 0], [0, b, 0], r, 48, t))
  w.collider([0, 1.9, 0], [2.64, 3.8, 2.64])
}

function armillary(w: World) {
  w.model('orbit', () => {
    w.ring(enamel, origin, Z, 1.47, 0.055, 96, 10)
    for (const z of [-0.045, 0.045]) w.ring(gilt, [0, 0, z], Z, 1.47, 0.021, 96)
    for (let i = 0; i < 60; i++)
      w.at(
        origin,
        0,
        () => {
          const major = i % 5 === 0,
            h = major ? 0.156 : 0.057
          w.box(gilt, [0, 1.455 - h / 2, 0], [major ? 0.035 : 0.017, h, 0.065])
          if (major) w.ellipsoid(gilt, [0, 1.47, 0.06], [0.035, 0.035, 0.025])
        },
        0,
        (i / 60) * TAU,
      )
    w.ellipsoid(gilt, [0, 1.47, 0], [0.142, 0.142, 0.142], 20, 12)
    w.ellipsoid(pearl, [0, -1.47, 0], [0.092, 0.092, 0.092], 16, 10)
  })
  w.model('globe', () => {
    w.ellipsoid(tint(enamel, 0x087785), origin, [0.498, 0.498, 0.498], 64, 36)
    for (let i = 0; i < 8; i++) w.at(origin, (i * TAU) / 16, () => w.ring(gilt, origin, Z, 0.5, 0.006, 48, 5))
    for (let i = -4; i <= 4; i++)
      w.ring(gilt, [0, i * 0.1, 0], Y, Math.sqrt(0.25 - i * i * 0.01), i ? 0.006 : 0.018, 48, 5)
    w.rod(gilt, [0, -0.96, 0], [0, 0.96, 0], 0.025, 10)
    w.ring(gilt, origin, Y, 0.692, 0.018, 56)
    w.ring(gilt, origin, Z, 0.934, 0.027, 80)
    for (const y of [-0.938, 0.938]) w.ellipsoid(gilt, [0, y, 0], [0.061, 0.096, 0.061], 12, 8)
    w.ellipsoid(pearl, [0.692, 0, 0], [0.094, 0.094, 0.094], 24, 16)
  })
  w.rod(gilt, [0, 0.72, 0], [0, 0.965, 0], 0.063, 16)
  for (const s of [-1, 1]) {
    w.ring(gilt, [0, 2.38, s * 0.028], Z, 1.622, 0.036, 112, 10)
    w.ring(gilt, [0, 2.38, 0], Y, 1.713, 0.017, 112)
    w.ellipsoid(gilt, [s * 1.621, 2.38, 0], [0.092, 0.092, 0.092], 16, 10)
  }
  w.rod(gilt, [0, 3.92, 0], [0, 4.23, 0], 0.06, 16, 0.005)
  w.ellipsoid(enamel, [0, 4, 0], [0.11, 0.11, 0.11])
}
export function createMeridian() {
  const world = new World({
    sun: { direction: [-0.66, 0.934, -0.42], energy: [8.4, 6.74, 4.56], sky: [0.82, 1.22, 1.81] },
    shadow: { target: [0, 3, 0], width: 25, height: 24 },
    reflections: [{ position: [0.17, 2.4, 0.51], bounds: [-7, -0.5, -9, 7, 8, 9] }],
    grid: { origin: [-7, 0, -9], spacing: 0.6, size: [25, 15, 31] },
    mirrors: [0],
    lights: [{ position: [0.4, 3.1, 1], color: [0.57, 0.29, 0.12], range: 2.5 }],
    fog: [0.077, 0.094, 0.122],
    skyColor: [0.24, 0.64, 1.42],
  })
  gallery(world)
  armillary(world)
  return world
}
