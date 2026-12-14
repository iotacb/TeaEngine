import { World, material, tint, random, shade, clamp, FX, Y, type V3 } from '@tea-engine/core/author'
import { pack } from '@tea-engine/core/compiler'
import { resources } from '../meridian/world'
import { mountain } from './mountain'
import { origin } from './stream'
import { beach } from './beach'

const w = new World({
  sun: { direction: [-0.52, 0.6, -0.86], energy: [6.9, 5.84, 4.33], sky: [0.83, 1.18, 1.63] },
  shadow: { target: [-18, 4, -2], width: 119, height: 78 },
  grid: { origin: [-73, -1, -40], spacing: 1.35, size: [82, 15, 52] },
  visibility: {
    spaces: [
      { mask: 1, bounds: [[-41, -2, -46, 60, 42, 44]] },
      { mask: 2, bounds: [[-65, 0, -13, -43, 9, 10]] },
    ],
    portals: [],
  },
  mirrors: [0, 1.077],
  lights: [],
  fog: [0.27, 0.42, 0.55],
  skyColor: [0.17, 0.54, 1.21],
  horizon: [1.32, 1.53, 1.69],
})
const cream = material(0, 0xfff2d9, 2.2, { rough: 0.47 })
const navy = tint(cream, 0x103347)
const red = tint(cream, 0xed4b20)
const brass = material(0, 0xe7a342, 1, { metal: 0.5, rough: 0.31 })
const glass = material(0, 0x174357, 1, { metal: 0.42, rough: 0.18 })
const rubber = tint(cream, 0x142126)
const stone = material(2, 0xe4cfad, 3.2, { density: 6, albedo: [0.46, 0.38, 0.32] })
const rust = tint(stone, 0xba5133)
const tile = material(3, 0x489caa, 2.1, { density: 8, fx: FX.tile })
const rng = random(610)

// A small harbour launch. The keel is below y=0 and the bow points down -Z.
w.model('launch', () => {
  const stations = [
    [-3.1, 0.025, 1.02],
    [-2.4, 0.69, 0.87],
    [-1.4, 1.01, 0.75],
    [-0.42, 1.09, 0.69],
    [1.9, 1.04, 0.62],
    [2.65, 0.89, 0.62],
  ]
  for (const s of [-1, 1]) {
    let prev: V3[] | undefined
    for (const [z, b, top] of stations) {
      const section: V3[] = [
        [0, -0.65, z * 0.78],
        [s * b * 0.86, -0.18, z * 0.94],
        [s * b * 0.93, 0.04, z * 0.96],
        [s * b, top - 0.18, z],
        [s * b, top - 0.09, z],
        [s * b, top, z],
        [s * b * 0.89, top, z * 0.97],
        [s * b * 0.83, 0.47, z * 0.94],
        [0, 0.47, z * 0.94],
      ]
      if (prev) {
        const colors = [rubber, red, navy, cream, rubber, brass, cream, tint(cream, 0xb67e48)]
        for (let i = 0; i < colors.length; i++) {
          const face = [prev[i], section[i], section[i + 1], prev[i + 1]]
          w.face(colors[i], s < 0 ? face : face.reverse())
        }
        w.rod(rubber, prev[4], section[4], 0.044)
        if (z < 1) {
          const rail = ([x, y, z]: V3): V3 => [x, y + 0.39, z]
          w.rod(cream, rail(prev[5]), rail(section[5]), 0.025)
          w.rod(cream, section[5], rail(section[5]), 0.022)
        }
      }
      prev = section
    }
    for (const z of [0.64, 1.43, 2.1]) {
      w.rod(cream, [s * 1.03, 0.73, z], [s * 1.095, 0.4, z - 0.04], 0.012)
      w.ellipsoid(rubber, [s * 1.09, 0.32, z], [0.09, 0.19, 0.09], 10, 6)
    }
    for (const z of [-1.18, -0.55, 0.08, 0.56]) w.box(cream, [s * 0.76, 1.49, z], [0.056, 0.78, 0.062])
    w.ring(red, [s * 0.804, 0.914, 0.19], [1, 0, 0], 0.218, 0.066, 28)
    for (const y of [0.7, 1.13]) w.rod(cream, [s * 0.804, y, 0.15], [s * 0.804, y, 0.23], 0.07)
    w.box(cream, [s * 0.88, 0.79, 2.51], [0.065, 0.42, 0.065])
    w.rod(navy, [s * 0.875, 0.58, 2.44], [s * 0.875, 0.9, 2.44], 0.043)
  }
  w.box(navy, [0, 0.15, 2.54], [1.74, 0.81, 0.21])
  w.box(cream, [0, 0.52, 2.65], [1.78, 0.09, 0.04])
  w.box(cream, [0, 0.27, -2.62], [0.085, 1.45, 0.53])
  w.bevelBox(cream, [0, 0.85, -0.35], [1.55, 0.78, 1.83], 0.062)
  w.bevelBox(glass, [0, 1.53, -0.31], [1.505, 0.62, 1.74], 0.036)
  for (const x of [-0.51, 0, 0.51]) w.box(cream, [x, 1.53, -0.31], [0.05, 0.64, 1.78])
  w.bevelBox(navy, [0, 1.846, -0.3], [1.76, 0.094, 2.07], 0.04)
  w.bevelBox(red, [0, 1.93, -0.3], [1.79, 0.138, 2.1], 0.065)
  w.box(navy, [0, 0.93, 0.58], [0.58, 0.85, 0.047])
  w.box(brass, [0.19, 0.88, 0.62], [0.11, 0.031, 0.042])
  w.bevelBox(cream, [0, 0.65, 2.12], [1.46, 0.34, 0.52], 0.075)
  w.rod(cream, [0, 2, -0.18], [0, 2.93, -0.18], 0.047, 10, 0.029)
  w.rod(navy, [-0.54, 2.46, -0.18], [0.54, 2.46, -0.18], 0.034)
  w.rod(navy, [0.53, 2, 0.04], [0.58, 3.31, 0.26], 0.016)
  w.rod(brass, [0, 2.87, -0.18], [0, 3.02, -0.18], 0.065)
  w.rod(navy, [-0.51, 2, 0.32], [-0.51, 2.42, 0.32], 0.115)
  w.rod(red, [-0.51, 2.25, 0.32], [-0.51, 2.35, 0.32], 0.12)
  w.face(red, [
    [0, 2.86, -0.18],
    [0, 2.56, -0.18],
    [0.17, 2.66, 0.47],
  ])
})

w.model('ring', () => {
  w.ring(red, [0, 0, 0], Y, 0.36, 0.101, 48, 12)
  for (let i = 0; i < 4; i++)
    w.at([0, 0, 0], (i * Math.PI) / 2, () => w.rod(cream, [-0.07, 0, 0.356], [0.07, 0, 0.356], 0.109, 16))
})

// Rock shelves, a striped stone tower and a low, broken horizon.
const rock = material(2, 0x645446, 3.5, { albedo: [0.17, 0.145, 0.12] })
for (const [x, z, r, h] of [
  [-18, -31, 8, 3],
  [-27, -27, 4, 1.5],
  [9, -42, 5, 1.6],
  [37, 18, 8, 3],
  [-31, 27, 9, 3],
]) {
  for (let i = 0; i < 56; i++) {
    const a = rng(0, 6.28),
      d = rng(0.04, 1),
      y = h * (1 - d * d) + rng(-0.4, 0.4)
    w.at(
      [x + r * d * Math.cos(a), y - 2.2, z + r * d * 0.72 * Math.sin(a)],
      a,
      () => {
        w.rod(tint(rock, i % 3 ? 0x766653 : 0x544d42), [0, -2, 0], [0, 2, 0], rng(1, 2.6), 7, rng(0.51, 1.34))
        if (i % 3 === 0) w.ellipsoid(tint(rock, 0x516433), [0, 2, 0], [1, 0.44, 1.2], 9, 5)
      },
      rng(-0.32, 0.32),
    )
  }
}
w.at([-18, 2.37, -31], 0, () => {
  w.rod(stone, [0, -2, 0], [0, 0.4, 0], 2.65, 32, 2.41)
  for (let i = 0; i < 5; i++) {
    w.rod(
      i % 2 ? red : cream,
      [0, 0.4 + i * 1.55, 0],
      [0, 0.4 + (i + 1) * 1.55, 0],
      1.61 - i * 0.11,
      32,
      1.5 - i * 0.11,
    )
    w.box(navy, [0, 1 + i * 1.55, 1.57 - i * 0.11], [0.31, 0.61, 0.16])
  }
  w.rod(navy, [0, 8.15, 0], [0, 8.48, 0], 1.25, 32, 1.64)
  w.rod(cream, [0, 8.48, 0], [0, 8.73, 0], 1.64, 32)
  w.rod(glass, [0, 8.73, 0], [0, 10.06, 0], 0.91, 16)
  for (let i = 0; i < 16; i++)
    w.at([0, 0, 0], (i * Math.PI) / 8, () => {
      w.rod(navy, [0, 8.73, 1.51], [0, 9.37, 1.51], 0.037)
      w.rod(brass, [0, 8.73, 0.91], [0, 10.06, 0.91], 0.042)
    })
  w.ring(navy, [0, 9.37, 0], Y, 1.51, 0.049, 32)
  w.rod(red, [0, 10.06, 0], [0, 11.11, 0], 1.25, 32, 0.14)
  w.rod(navy, [0, 11.11, 0], [0, 12.12, 0], 0.045)
})
for (let i = 0; i < 9; i++) {
  const a = i * 0.75,
    r = rng(82, 104)
  w.at([r * Math.sin(a), -1, r * Math.cos(a)], a, () => {
    const slate = tint(rock, 0x718387)
    const peak = rng(6, 14)
    let last: V3 = [-23, 0, 0]
    for (let j = 1; j <= 48; j++) {
      const h = Math.sin((j * Math.PI) / 48) * (peak + 2 * Math.sin(j * 0.47) + rng(-0.9, 0.9))
      const next: V3 = [-23 + j * 0.96, h, rng(-2, 2)]
      const a: V3 = [last[0], 0, last[2] - 5],
        b: V3 = [next[0], 0, next[2] - 5]
      w.face(slate, [a, last, next, b])
      last = next
    }
  })
}

// A tidal bath. Only the bed and its stonework are cooked into the level.
w.at([24, 0, 0], 0, () => {
  w.box(tile, [0, -0.17, 0], [20, 2, 18], true)
  for (const s of [-1, 1]) {
    w.box(stone, [s * 7.5, 0.94, 0], [5, 0.25, 18], true)
    w.box(stone, [0, 0.94, s * 7.5], [10, 0.25, 3], true)
    w.box(cream, [s * 5.1, 1.054, 0], [0.2, 0.063, 12.4])
    w.box(cream, [0, 1.054, s * 6.1], [10, 0.063, 0.2])
    w.floor(navy, [s * 1.65, 0.835, 0], 0.11, 10.9)
    for (const z of [-5.4, 5.4]) w.floor(navy, [s * 1.65, 0.836, z], 1, 0.11)
    w.collider([s * 9.85, 2, 0], [0.2, 3, 18])
    w.collider([0, 2, s * 8.85], [20, 3, 0.2])
    for (let i = -4; i <= 4; i++) {
      w.rod(navy, [s * 9.84, 1, i * 2], [s * 9.84, 1.91, i * 2], 0.036)
      w.rod(navy, [i * 2, 1, s * 8.84], [i * 2, 1.91, s * 8.84], 0.036)
    }
    for (const y of [1.51, 1.91]) {
      w.rod(navy, [s * 9.84, y, -8.84], [s * 9.84, y, 8.84], 0.028)
      w.rod(navy, [-9.84, y, s * 8.84], [9.84, y, s * 8.84], 0.028)
    }
    for (const x of [3.7, 4.29]) {
      w.rod(brass, [s * x, 0.83, 5.71], [s * x, 1.72, 5.71], 0.039)
      w.rod(brass, [s * x, 1.07, 6.42], [s * x, 1.72, 6.42], 0.039)
      w.rod(brass, [s * x, 1.72, 5.71], [s * x, 1.72, 6.42], 0.039)
    }
  }
  for (let i = -2; i <= 2; i++) {
    w.at([i * 3.1, 1.065, -6.8], 0, () => {
      for (const s of [-1, 1]) {
        w.box(rust, [s * 1.398, 1.62, 0], [0.304, 3.24, 1.46], true)
        w.box(stone, [s * 1.398, 3.13, 0], [0.35, 0.23, 1.63])
        w.box(stone, [s * 1.398, 0.31, 0], [0.35, 0.62, 1.63])
      }
      for (let j = 0; j < 20; j++) {
        const p = (n: number, r: number, z: number): V3 => [
          r * Math.cos((n * Math.PI) / 20),
          3.24 + r * Math.sin((n * Math.PI) / 20),
          z,
        ]
        for (const z of [-0.73, 0.73]) {
          const face: V3[] = [
            p(j, 1.245, z),
            [p(j, 1.245, z)[0], 4.79, z],
            [p(j + 1, 1.245, z)[0], 4.79, z],
            p(j + 1, 1.245, z),
          ]
          w.face(rust, z < 0 ? face.reverse() : face)
        }
        w.face(stone, [p(j, 1.245, -0.73), p(j, 1.245, 0.73), p(j + 1, 1.245, 0.73), p(j + 1, 1.245, -0.73)])
      }
      w.box(stone, [0, 4.91, 0], [3.1, 0.24, 1.77])
      if (!i) {
        w.box(tile, [0, 1.46, 0], [2.5, 2.92, 1.48], true)
        w.box(cream, [0, 2.99, 0.23], [2.55, 0.18, 2.27])
        w.box(navy, [0, 3.1, 0.33], [2.26, 0.04, 2.06])
      }
    })
  }
  for (const z of [-5.3, -1.7, 2.1, 5.6]) {
    w.rod(rust, [7.1, 1.065, z], [7.1, 1.9, z], 0.41, 16, 0.61)
    w.rod(rock, [7.1, 1.9, z], [7.1, 2.53, z], 0.135, 8)
    for (let j = 0; j < 18; j++)
      w.ellipsoid(
        tint(rock, j % 2 ? 0x436544 : 0x66844a),
        [7.1 + rng(-0.54, 0.54), rng(2.4, 3.62), z + rng(-0.42, 0.42)],
        [0.48, 0.76, 0.53],
        8,
        5,
      )
  }
})

// Wet sand is darker below the high-water mark. The ocean shader meets
// the same profile that supports the walker.
const sand = material(2, 0xdbc69e, 2.1, { albedo: [0.47, 0.38, 0.28], rough: 0.81 })
const sandPoint = (x: number, z: number): V3 => [x, beach(x, z), z]
for (let i = -49; i < 37; i++) {
  for (let j = 12; j < 44; j++) {
    const p = sandPoint(i, j),
      y = beach(i + 0.5, j + 0.5)
    const dry = clamp((y + 0.14) * 1.24)
    const mat = { ...shade(sand, 0.65 + 0.35 * dry), rough: 0.49 + 0.31 * dry }
    w.face(mat, [p, sandPoint(i, j + 1), sandPoint(i + 1, j + 1), sandPoint(i + 1, j)])
    if (i >= -23 && i < 6 && j >= 16 && j < 34) w.collider([i + 0.5, y - 1, j + 0.5], [1, 2, 1])
  }
}
for (const z of [16, 34]) w.collider([-8.5, 0, z], [30, 8, 0.35])
for (const x of [-23, 6]) w.collider([x, 0, 25], [0.35, 8, 18])
for (let i = 0; i < 580; i++) {
  const x = rng(-38, 32),
    z = rng(23, 36),
    y = beach(x, z)
  const r = rng(0.02, 0.13) * (y > 0.7 ? 4 : 1)
  w.ellipsoid(tint(rock, i % 2 ? 0x746753 : 0x9e8c74), [x, y, z], [r, 0.38 * r, 0.75 * r], 6, 3)
  if (y < 0.6) continue
  for (let k = 0; k < 8; k++) {
    const u = x + rng(-0.29, 0.29),
      v = z + rng(-0.27, 0.27)
    w.face(tint(sand, k % 2 ? 0x79733a : 0xa59149), [
      [u, y - 0.1, v],
      [u + 0.051, y - 0.1, v],
      [u + rng(-0.24, 0.38), y + rng(0.21, 0.76), v + 0.12],
    ])
  }
}

// Separate sightlines keep the alpine valley out of the harbour panorama.
for (const face of w.faces) face.spaces = 1
w.space(2, () => w.at(origin, Math.PI, () => mountain(w)))

await pack(w, 'water', resources)
