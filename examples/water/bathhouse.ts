import {
  World,
  material,
  tint,
  shade,
  random,
  FX,
  Kind,
  tilePanel,
  TAU,
  X,
  Y,
  Z,
  type V3,
  type Light,
  type Daylight,
} from '@tea-engine/core/author'
import { pack } from '@tea-engine/core/compiler'
import { alder, fan, headland } from './landscape'
import { inflatables } from './inflatables'
import { barHeight, deck, floatSpan, poolDepth, poolLength, poolWidth, post, rail } from './drift-layout'

// A mountain lido with its own small probe grid and two lighting states.
const lamps: Light[] = []
const shadow = { target: [0, 1.8, 0] as V3, width: 32, height: 20 }
const dusk: Daylight = {
  sun: { direction: [-0.91, 0.387, -0.38], energy: [9.7, 7.36, 4.52], sky: [0.67, 1.05, 1.69] },
  skyColor: [0.059, 0.234, 0.65],
  horizon: [0.46, 0.79, 1.16],
  fog: [0.081, 0.169, 0.278],
  shadow,
  lamps,
}
const w = new World({
  ...dusk,
  skies: {
    night: {
      sun: { direction: [-1, 0.46, -0.32], energy: [0.11, 0.22, 0.46], sky: [0.017, 0.043, 0.15] },
      skyColor: [0.001, 0.008, 0.042],
      horizon: [0.023, 0.047, 0.099],
      fog: [0.018, 0.034, 0.078],
      night: 1,
      shadow,
      lamps,
    },
  },
  directional: true,
  hybrid: true,
  contactRadius: 0.28,
  grid: { origin: [-8, -2.62, -12.5], spacing: 0.5, size: [33, 23, 51] },
  mirrors: [0, deck],
  reflections: [{ position: [0, 1.85, 0.1], bounds: [-7.7, -2.46, -12, 7.7, 8, 12] }],
  lights: [
    ...[-1, 1].map(s => ({ position: [0, 3.8, 9.71 * s] as V3, color: [4.9, 4.35, 2.95] as V3, range: 4.79 })),
    { position: [1.73, 3.39, 3], color: [6.31, 5.67, 4.76], range: 8.69 },
    { position: [-1.23, 3.39, -3], color: [6.31, 5.67, 4.76], range: 8.69 },
    { position: [5.26, 2, 3.29], color: [1.66, 1.26, 0.94], range: 4.13 },
    ...[-4, 0, 4].map(z => ({ position: [0, -0.8, z] as V3, color: [0.79, 1.97, 3.1] as V3, range: 4.9 })),
  ],
})
const pearl = material(0, 0xfff6ea, 1.7, { rough: 0.32, finish: { clearcoat: 0.37, coatRoughness: 0.16 } })
const gilded = material(4, 0xeab45f, 0.43, {
  metal: 0.96,
  rough: 0.25,
  finish: { name: 'Brass', roughnessScale: 1.43, anisotropy: 0.41, normalScale: 0.47, clearcoat: 0.13 },
})
const bronze = tint(gilded, 0x68422b)
const steel = material(4, 0xe7f0f5, 0.36, {
  metal: 1,
  rough: 0.16,
  finish: { name: 'Handrails', roughnessScale: 0.76, normalScale: 0.35, anisotropy: 0.66, wetness: 0.11 },
})
const onyx = tint(pearl, 0x11232a)
const blue = tint(pearl, 0x122d47)
const band = tint(pearl, 0x126e77)
const glaze = material(3, 0x237676, 1.5, {
  fx: FX.tile,
  density: 10,
  rough: 0.27,
  albedo: [0.6, 0.6, 0.58],
  finish: {
    name: 'Wall glaze',
    height: 0.003,
    normalScale: 0.85,
    clearcoat: 0.52,
    coatRoughness: 0.13,
    weathering: 0.06,
  },
})
const bed = tint(
  {
    ...glaze,
    scale: [1.6, 1.6],
    density: 12,
    finish: { name: 'Pool mosaic', height: 0.002, normalScale: 0.67, clearcoat: 0.14 },
  },
  0xcfedf1,
)
const lining = tint({ ...bed, scale: [1.28, 1.28] }, 0xa2e5df)
const wall = material(1, 0xf6e3c9, 3.1, {
  density: 9,
  rough: 0.75,
  albedo: [0.57, 0.55, 0.49],
  finish: { name: 'Limewash', normalScale: 0.64, height: 0.002 },
})
const stone = material(2, 0xffebcc, 2.8, {
  density: 9,
  rough: 0.39,
  albedo: [0.25, 0.22, 0.15],
  finish: { normalScale: 0.82, height: 0.004 },
})
const travertine = material(3, 0xe1ceaf, 2.4, {
  density: 12,
  fx: FX.floor,
  wet: 1,
  albedo: [0.61, 0.6, 0.58],
  finish: {
    name: 'Deck',
    normalScale: 0.89,
    height: 0.0037,
    clearcoat: 0.28,
    coatRoughness: 0.17,
    roughnessScale: 1.13,
    wetness: 0.28,
    puddles: 0.45,
    wetRoughness: 0.084,
    wetDarkening: 0.14,
    rippleScale: 0.59,
  },
})
const walnut = material(5, 0xf2eaee, [2.67, 2.7], {
  density: 8,
  rough: 0.37,
  albedo: [0.2, 0.06, 0.02],
  finish: {
    name: 'Varnish',
    clearcoat: 0.46,
    coatRoughness: 0.225,
    roughnessScale: 0.91,
    normalScale: 0.34,
    height: 0.002,
  },
})
const mahogany = tint(walnut, 0x955d55)
const windowGlass = material(0, 0xc0e6f8, 1, {
  kind: Kind.glass,
  fx: FX.pane,
  trace: false,
  rough: 0.07,
  finish: {
    name: 'Glazing',
    ior: 1.51,
    thickness: 0.012,
    absorptionDistance: 0.18,
    transmission: 0.982,
    normalScale: 0.39,
    frost: 0.045,
    weathering: 0.22,
  },
})
const lamp = tint({ ...pearl, trace: false, fx: FX.lamp }, 0xffda92)
const aqua = tint(lamp, 0x57f9ed)
const paint = tint(pearl, 0xe33822)
const robe = tint({ ...pearl, fx: FX.fabric, rough: 0.91, finish: { weathering: 0.29 } }, 0xf3e7d2)
const half = poolWidth / 2,
  end = poolLength / 2

// Handrails return under the coping. Keep every underwater rung visible
// from the swimming camera as well as through the refracted view.
function ladder(x: number, z: number) {
  const sign = Math.sign(x)
  for (const offset of [-0.31, 0.31]) {
    const path: V3[] = [
      [x - sign * 0.28, -1.7, z + offset],
      [x - sign * 0.28, 0.69, z + offset],
    ]
    for (let i = 0; i <= 32; i++) {
      const a = (i * Math.PI) / 32
      path.push([x + sign * (0.09 - 0.37 * Math.cos(a)), 0.75 + 0.37 * Math.sin(a), z + offset])
    }
    path.push([x + sign * 0.46, deck, z + offset])
    w.tube(steel, path, 0.034, 24)
    w.rod(bronze, [x + sign * 0.46, deck, z + offset], [x + sign * 0.46, 0.2, z + offset], 0.078, 16)
    w.rod(steel, [x - sign * 0.28, -1.7, z + offset], [x, -1.7, z + offset], 0.033)
  }
  for (let i = 0; i < 6; i++) w.box(steel, [x - sign * 0.28, 0.074 - 0.304 * i, z], [0.12, 0.036, 0.66])
  w.collider([x + sign * 0.18, 0.62, z], [0.68, 1.12, 0.71])
}

w.floor(bed, [0, -poolDepth, 0], poolWidth, poolLength)
for (const s of [-1, 1]) {
  w.box(lining, [s * (half + 0.08), -1.2, 0], [0.16, 2.6, poolLength])
  w.box(lining, [0, -1.2, s * (end + 0.08)], [poolWidth + 0.32, 2.6, 0.16])
  w.floor(travertine, [s * 5.9, deck, 0], 3.4, 24)
  w.floor(travertine, [0, deck, s * 10.5], poolWidth, 3)
  w.collider([s * 5.9, deck - 0.23, 0], [3.4, 0.46, 24])
  w.collider([0, deck - 0.23, s * 10.5], [poolWidth, 0.46, 3])
  // A continuous collision floor lets the controller swim across the
  // frame. The camera height is selected in the game loop.
  // Only the coping needs a real silhouette. Preserve the smooth collision
  // plane while individual porcelain lips catch the grazing sunlight.
  const grout = tint(pearl, 0x948e80)
  const edge = { ...pearl, finish: { name: 'Coping', wetness: 0.46, wetDarkening: 0.08, clearcoat: 0.33 } }
  w.box(grout, [s * (half + 0.09), 0.119, 0], [0.21, 0.1, 18.42])
  w.box(grout, [0, 0.119, s * (end + 0.09)], [poolWidth - 0.03, 0.1, 0.21])
  tilePanel(w, {
    p: [s * (half + 0.09) - 0.105, 0.181, 9.21],
    u: [0.21, 0, 0],
    v: [0, 0, -18.42],
    count: [1, 79],
    depth: 0.011,
    radius: 0.0037,
    joint: 0.003,
    damage: 0.021,
    face: edge,
    grout,
  })
  tilePanel(w, {
    p: [-half + 0.015, 0.181, s * (end + 0.09) + 0.105],
    u: [poolWidth - 0.03, 0, 0],
    v: [0, 0, -0.21],
    count: [36, 1],
    depth: 0.011,
    radius: 0.0037,
    joint: 0.003,
    damage: 0.021,
    face: edge,
    grout,
  })
  w.floor(bronze, [s * (half + 0.29), deck + 0.005, 0], 0.144, 18.7)
  w.floor(bronze, [0, deck + 0.005, s * (end + 0.29)], poolWidth + 0.57, 0.144)
  for (let i = 0; i < 177; i++) w.floor(gilded, [s * (half + 0.29), deck + 0.009, -9.244 + i * 0.105], 0.142, 0.054)
  for (let i = 0; i < 85; i++) w.floor(gilded, [-4.41 + i * 0.105, deck + 0.009, s * (end + 0.29)], 0.054, 0.142)
  for (const y of [-0.08, -1.94]) {
    w.box(blue, [s * (half - 0.003), y, 0], [0.008, 0.113, 18])
    w.box(blue, [0, y, s * (end - 0.003)], [poolWidth, 0.113, 0.008])
  }
  for (const x of [-2.1, 2.1]) {
    w.floor(blue, [x, -poolDepth + 0.008, s * 7.85], 1.32, 0.195)
    w.box(blue, [x, -1.46, s * (end - 0.017)], [0.18, 1.98, 0.023])
    w.box(blue, [x, -0.96, s * (end - 0.022)], [0.79, 0.16, 0.026])
  }
  for (const z of [-6.6, -2.2, 2.2, 6.6]) {
    const p: V3 = [s * (half - 0.038), -0.94, z]
    w.ring(steel, p, X, 0.152, 0.036, 24)
    w.disc(aqua, p, [-s, 0, 0], 0.15, 24)
    lamps.push({ position: [s * (half - 0.24), -0.94, z], color: [0.17, 1.59, 2.03], range: 5.7 })
  }
}
w.collider([0, -0.076, 0], [poolWidth, 0.15, poolLength])
for (const x of [-2.1, 2.1]) w.floor(blue, [x, -poolDepth + 0.007, 0], 0.19, 15.7)
for (const x of [-3.35, 3.35])
  for (const z of [-4.6, 4.6]) {
    w.disc(bronze, [x, -poolDepth + 0.01, z], Y, 0.159)
    for (let i = -5; i <= 5; i++) {
      const r = Math.sqrt(0.14 ** 2 - (i * 0.024) ** 2)
      w.rod(steel, [x - r, -poolDepth + 0.02, z + i * 0.024], [x + r, -poolDepth + 0.02, z + i * 0.024], 0.006, 5)
    }
  }
ladder(-half, 4.83)
ladder(half, 6.29)
ladder(half, -4.75)

// Vault with brass ribs. Face normals point into the room for the bake.
function arch(i: number, z: number, inset = 0): V3 {
  const a = (Math.PI * i) / 40
  return [-(7.62 - inset) * Math.cos(a), 4.97 + (3.08 - inset) * Math.sin(a), z]
}
for (let i = 0; i < 40; i++) {
  const p = arch(i, -12),
    q = arch(i + 1, -12)
  w.panel(wall, p, [q[0] - p[0], q[1] - p[1], 0], [0, 0, 24])
  if (i) w.rod(shade(stone, 0.83), arch(i, -12, 0.014), arch(i, 12, 0.014), 0.018, 5)
}
for (let z = -12; z <= 12; z += 4) {
  const path = (offset: number, d: number) => Array.from({ length: 41 }, (_, i) => arch(i, z + offset, d))
  w.tube(onyx, path(0, 0.01), 0.109, 8)
  for (const s of [-1, 1]) w.tube(gilded, path(s * 0.103, 0.04), 0.024)
}

// West-facing arched windows and a low balustrade.
w.collider([-7.64, 2, 0], [0.24, 5, 24])
w.box(glaze, [-7.66, 0.35, 0], [0.31, 0.89, 24])
w.box(pearl, [-7.59, 0.77, 0], [0.36, 0.1, 24])
for (let i = 0; i < 6; i++) {
  const z = -10 + 4 * i
  w.at([-7.59, 0, z], Math.PI / 2, () => {
    const point = (k: number, r: number, d: number): V3 => [
      r * Math.cos((k * Math.PI) / 22),
      3.12 + r * Math.sin((k * Math.PI) / 22),
      d,
    ]
    const pane: V3[] = [
      [-1.84, 0.81, -0.028],
      [1.84, 0.81, -0.028],
      ...Array.from({ length: 23 }, (_, j) => point(j, 1.84, -0.028)),
    ]
    w.face(
      windowGlass,
      pane,
      pane.map(([x, y]) => [0.5 + x / 3.68, (y - 0.81) / 4.15]),
    )
    for (let j = 0; j < 22; j++) {
      const a = point(j, 1.84, 0),
        b = point(j + 1, 1.84, 0)
      w.face(glaze, [a, [a[0], 5.03, 0], [b[0], 5.03, 0], b])
    }
    for (const s of [-1, 1]) {
      w.box(glaze, [1.92 * s, 2.8, 0], [0.16, 4.46, 0.3])
      w.rod(gilded, [1.84 * s, 0.82, 0.055], [1.84 * s, 3.12, 0.055], 0.04)
      w.rod(onyx, [1.75 * s, 0.82, 0.045], [1.75 * s, 3.12, 0.045], 0.046)
    }
    for (const r of [1.84, 1.75])
      w.tube(
        r > 1.8 ? gilded : onyx,
        Array.from({ length: 23 }, (_, j) => point(j, r, 0.055)),
        0.046,
      )
    for (const u of [-0.88, 0, 0.88])
      w.rod(bronze, [u, 0.82, 0], [u, 3.12 + Math.sqrt(1.75 ** 2 - u * u), 0], 0.022)
    w.rod(bronze, [-1.85, 3.12, 0], [1.85, 3.12, 0], 0.031)
    w.rod(bronze, [-1.85, 2.02, 0], [1.85, 2.02, 0], 0.019)
    for (let j = 1; j < 8; j++) {
      if (j === 4) continue
      w.rod(bronze, point((22 * j) / 8, 0.37, 0.025), point((22 * j) / 8, 1.77, 0.025), 0.014, 6)
    }
    w.tube(
      gilded,
      Array.from({ length: 23 }, (_, j) => point(j, 0.37, 0.026)),
      0.023,
      8,
    )
    w.rod(gilded, [-2, 1.22, 0.12], [2, 1.22, 0.12], 0.037)
    for (let j = -5; j <= 5; j++) w.rod(onyx, [j * 0.34, 0.81, 0.12], [j * 0.34, 1.22, 0.12], 0.011)
  })
}

// Layered headlands across the lake and a small grove on the near bank.
const shale = material(7, 0xa0b4ca, 6, { trace: false })
for (let row = 0; row < 3; row++) {
  const radius = 30 + row * 19
  for (let i = -1; i <= 1; i++) {
    const z = 71 * i + 9 * Math.sin(row * 1.72 + i)
    w.at([-radius, -3.3, z], -Math.PI / 2, () => {
      const rock = tint(shale, [0x578373, 0x5790b3, 0x79ace0][row])
      headland(w, rock, 6, 504 + row * 52 + i, 94, 23 + row * 4, 7 + row * 8.6, 92 - row * 32)
    })
  }
}
w.floor(
  material(0, 0x45758b, 5, { trace: false, rough: 0.73, finish: { clearcoat: 0.06 } }),
  [-46, -3.32, 0],
  88,
  222,
)
w.box(tint({ ...stone, trace: false, density: 0 }, 0x87845b), [-9.96, -2.14, 0], [4.3, 3.98, 39])
w.box(tint({ ...stone, trace: false, density: 0 }, 0xd8bc8d), [-8.37, -0.14, 0], [1.16, 0.19, 32])
for (const z of [-10.91, -3.79, 4.52, 11.38]) {
  w.at([-10.98, -0.14, z], z, () => alder(w, stone, 6, Math.round(935 * z)))
}

function sconce(x: number, y: number, d: number) {
  w.bevelBox(bronze, [x, y, d], [0.26, 0.91, 0.096], 0.028)
  w.rod(lamp, [x, y - 0.295, d + 0.123], [x, y + 0.295, d + 0.123], 0.087, 14)
  for (const s of [-1, 1]) {
    w.rod(gilded, [x, y + 0.295 * s, d + 0.123], [x, y + 0.337 * s, d + 0.123], 0.115, 16)
    w.rod(gilded, [x + 0.081 * s, y - 0.31, d + 0.174], [x + 0.081 * s, y + 0.31, d + 0.174], 0.012)
  }
  lamps.push({ position: w.point([x, y, d + 0.31]), color: [5.41, 2.61, 0.91], range: 6.7 })
}

function bench() {
  for (let i = 0; i < 5; i++)
    w.bevelBox(shade(walnut, 1.37), [0, 0.62, i * 0.088 + 0.26], [2.43, 0.052, 0.082], 0.011)
  for (const s of [-1, 1]) {
    w.box(onyx, [s * 0.94, 0.55, 0.42], [0.08, 0.082, 0.46])
    for (const z of [0.29, 0.55]) w.rod(bronze, [s * 0.94, deck, z], [s * 0.94, 0.56, z], 0.032)
  }
  for (let i = 0; i < 3; i++) {
    w.bevelBox(i === 1 ? band : robe, [0.71 + i * 0.017, 0.69 + i * 0.09, 0.427], [0.61, 0.086, 0.36], 0.038)
    w.box(gilded, [0.905, 0.69 + i * 0.09, 0.611], [0.017, 0.049, 0.004])
  }
  w.collider([0, 0.43, 0.42], [2.39, 0.51, 0.51])
}

// Glazed wainscot, fluted walnut lockers and a clerestory frieze.
w.at([7.6, 0, 0], -Math.PI / 2, () => {
  w.box(mahogany, [0, 2.49, -0.13], [24, 5, 0.25], true)
  for (let i = 0; i < 6; i++) {
    const x = -10 + i * 4
    for (const s of [-1, 0, 1]) {
      w.at([x + s * 1.097, 0, 0], 0, () => {
        w.box(walnut, [0, 1.49, 0.018], [1.055, 2.6, 0.065])
        for (let j = 0; j < 5; j++) w.box(onyx, [0, 2.41 + j * 0.046, 0.054], [0.54, 0.02, 0.012])
        for (const t of [-1, 1]) {
          w.box(bronze, [t * 0.439, 1.51, 0.055], [0.022, 2.32, 0.014])
          w.box(bronze, [0, 1.51 + t * 1.16, 0.055], [0.889, 0.022, 0.014])
        }
        w.bevelBox(gilded, [0.329, 1.26, 0.081], [0.102, 0.202, 0.064], 0.021)
        w.rod(onyx, [0.329, 1.26, 0.113], [0.329, 1.26, 0.17], 0.031)
        w.rod(gilded, [0.319, 1.26, 0.17], [0.194, 1.26, 0.17], 0.021)
      })
    }
    w.box(glaze, [x, 3.91, 0.039], [3.99, 2.14, 0.1])
    for (let j = -11; j <= 11; j++) w.rod(bronze, [x + 0.15 * j, 3.17, 0.12], [x + 0.15 * j, 4.79, 0.12], 0.02)
    if (i === 1 || i === 4) w.at([x, 0, 0.1], 0, bench)
    w.box(shade(walnut, 0.7), [x - 2, 2.51, 0.131], [0.54, 4.93, 0.26])
    sconce(x - 2, 2.29, 0.29)
  }
  for (const y of [0.23, 2.89, 3.04, 4.78]) {
    w.box(onyx, [0, y, 0.147], [24, 0.105, 0.23])
    w.box(gilded, [0, y + 0.045, 0.279], [24, 0.027, 0.039])
  }
  // A shallow gallery runs above the lockers. Stand the balusters
  // proud of the wall so they catch the low light from the windows.
  w.box(stone, [0, 3.21, 0.56], [24, 0.23, 1.05])
  w.box(pearl, [0, 3.32, 1.08], [24, 0.13, 0.087])
  for (const y of [3.18, 3.48, 4.24]) w.rod(gilded, [-12, y, 1.05], [12, y, 1.05], 0.032)
  for (let j = -47; j <= 47; j++) {
    const x = j * 0.25
    w.rod(bronze, [x, 3.33, 1.05], [x, 4.24, 1.05], j % 4 ? 0.013 : 0.027, 6)
    if (j % 4 === 0) w.ellipsoid(gilded, [x, 4.27, 1.05], [0.046, 0.072, 0.046], 8, 5)
  }
  const ivy = random(965)
  for (const x of [-9.7, -2.36, 5.51, 10.43]) {
    w.bevelBox(band, [x, 3.54, 0.81], [1.39, 0.39, 0.39], 0.035)
    w.box(gilded, [x, 3.72, 0.81], [1.42, 0.022, 0.42])
    lamps.push({ position: w.point([x, 4.21, 1.16]), color: [0.92, 0.67, 0.26], range: 2.68 })
    for (let i = 0; i < 9; i++) {
      const start = x + ivy(-0.59, 0.59),
        length = ivy(0.27, 1.1)
      const point = (t: number): V3 => [
        start + 0.086 * Math.sin(i + 5.6 * t),
        3.76 + 0.18 * Math.sin(t * 3) - length * t,
        1.01 + 0.23 * Math.min(1, 4 * t) + 0.06 * Math.sin(t * 5 + i),
      ]
      const leaf = tint({ ...pearl, fx: FX.leaf }, [0x306346, 0x679143, 0x8ca943][i % 3])
      const path = Array.from({ length: 8 }, (_, j) => point(j / 7))
      w.tube(leaf, path, 0.006, 4)
      for (let j = 0; j < 8; j++) {
        const [u, v, d] = path[j],
          side = j % 2 ? 1 : -1,
          r = ivy(0.081, 0.158)
        const tip: V3 = [u + r * side, v - r * 0.74, d + 0.051]
        const base: V3 = [u, v, d]
        const middle: V3 = [u + r * side * 0.62, v - r * 0.39, d + 0.073]
        for (const s of [-1, 1]) {
          const edge: V3 = [u + r * side * (0.52 + s * 0.37), v + r * (-0.32 + s * 0.51), d + 0.023]
          w.face(leaf, [base, edge, middle])
          w.face(leaf, [middle, edge, tip])
        }
      }
    }
  }
})

// Sunburst clock and matching end walls.
for (const s of [-1, 1]) {
  w.at([0, 0, s * 12], s === 1 ? Math.PI : 0, () => {
    w.box(glaze, [0, 2.44, -0.16], [15.4, 5.14, 0.32], true)
    w.box(wall, [0, 6.56, -0.16], [15.4, 3.17, 0.32])
    for (const y of [0.285, 1.21, 4.89]) w.box(gilded, [0, y, 0.036], [15.2, 0.042, 0.063])
    for (const sign of [-1, 1]) {
      for (const x of [2.78, 6.72]) {
        w.box(onyx, [x * sign, 2.48, 0.083], [0.26, 4.95, 0.16])
        w.box(gilded, [x * sign, 2.54, 0.174], [0.046, 4.83, 0.023])
        sconce(x * sign, 2.3, 0.181)
      }
      w.at([4.76 * sign, 0, 0.32], 0, bench)
      w.ring(paint, [sign * 4.76, 2.31, 0.12], Z, 0.448, 0.095, 40, 9)
      for (let j = 0; j < 4; j++)
        w.at(
          [sign * 4.76, 2.31, 0.127],
          0,
          () => w.rod(robe, [-0.072, 0.447, 0], [0.072, 0.447, 0], 0.099, 12),
          0,
          (TAU * j) / 4,
        )
    }
    w.rod(onyx, [0, 3.4, 0.015], [0, 3.4, 0.084], 1.54, 72)
    w.disc(pearl, [0, 3.4, 0.115], Z, 1.073, 72)
    for (const r of [1.03, 1.12, 1.51, 1.97]) w.ring(gilded, [0, 3.4, 0.127], Z, r, 0.028, 72)
    for (let j = 0; j < 60; j++)
      w.at(
        [0, 3.4, 0.133],
        0,
        () => {
          w.box(onyx, [0, 0.929, 0], [j % 5 ? 0.016 : 0.045, j % 5 ? 0.062 : 0.141, 0.016])
          w.box(gilded, [0, 1.316, 0], [0.018, 0.351, 0.019])
          if (!(j % 2)) w.box(gilded, [0, 1.79, -0.077], [0.027, 0.61, 0.038])
        },
        0,
        (TAU * j) / 60,
      )
    w.rod(onyx, [0, 3.4, 0.146], [0.53, 3.72, 0.146], 0.042, 8, 0.021)
    w.rod(onyx, [0, 3.4, 0.157], [-0.65, 3.97, 0.157], 0.033, 8, 0.016)
    w.disc(gilded, [0, 3.4, 0.21], Z, 0.097, 16)
  })
}

// Floor pots with arching, folded leaves.
for (const [x, z] of [
  [-6.57, -10.65],
  [6.58, -10.67],
  [-6.63, 10.48],
  [6.55, 10.45],
  [-6.95, -0.37],
  [6.83, -3.36],
]) {
  w.at([x, deck, z], 0, () => {
    w.lathe(
      band,
      [0, 0, 0],
      [
        [0, 0.26],
        [0.08, 0.29],
        [0.57, 0.412],
        [0.63, 0.449],
        [0.71, 0.443],
      ],
      20,
    )
    w.ring(gilded, [0, 0.615, 0], Y, 0.441, 0.017)
    w.disc(onyx, [0, 0.715, 0], Y, 0.41)
    w.at([0, 0.72, 0], z, () => fan(w, 6, Math.round(183 * x - 367 * z), 1.03))
    w.collider([0, 0.4, 0], [0.75, 0.8, 0.75])
  })
}

// Both curtains share a brass track on the east deck.
w.rod(gilded, [post, deck, rail.z], [post, rail.y + 0.19, rail.z], 0.045, 12)
w.collider([post, 1.51, rail.z], [0.102, 2.7, 0.102])
w.rod(gilded, [post - 0.075, barHeight, rail.z], [7.54, barHeight, rail.z], 0.035, 12)
w.ellipsoid(gilded, [post, rail.y + 0.176, rail.z], [0.084, 0.084, 0.084])
for (let i = 0; i <= 12; i++)
  w.ring(bronze, [post + (rail.width * i) / 12, barHeight, rail.z], X, 0.071, 0.013, 12, 5)

// Movable lane markers and a striped beach ball.
for (const [id, mat] of [
  ['ivory', pearl],
  ['coral', paint],
] as const)
  w.model(id, () => {
    w.rod(onyx, [0, 0, -floatSpan * 0.51], [0, 0, floatSpan * 0.51], 0.019, 7)
    for (const s of [-1, 1]) {
      const z = s * floatSpan * 0.25
      w.rod(mat, [0, 0, z - 0.098], [0, 0, z + 0.098], 0.067, 10)
      w.ring(mat, [0, 0, z], Z, 0.064, 0.012, 10, 5)
    }
  })
inflatables(w, pearl, 8)

await pack(w, 'drift', {
  files: [
    'press-glaze',
    'lido-lime',
    'press-cement',
    'lido-tile',
    'lido-brush',
    'press-deck',
    'lido-foliage',
    'press-shale',
    'lido-vinyl',
  ],
  relief: [1, 2, 3, 4, 5, 7, 8],
  masks: [3, 4],
  weather: 'weather',
})
