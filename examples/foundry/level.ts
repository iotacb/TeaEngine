import { World, FX, Kind, tint, TAU, Y, Z, tilePanel, reliefPatch, type V3 } from '../../src/engine/author'
import { pack } from '../../tools/compiler'
import { makeScans } from './scans'

const { cement, deck, shale, enamel, ridge, library } = await makeScans()
const floor = { ...cement, fx: FX.floor, wet: 1 }
const wall = tint({ ...cement, albedo: [0.37, 0.32, 0.28], density: 6 }, 0xf7debf)
const dark = tint({ ...enamel, metal: 0.79, rough: 0.36 }, 0x222c34)
const chrome = tint({ ...enamel, metal: 0.96, rough: 0.136 }, 0xe3e6ee)
const green = tint({ ...enamel, metal: 0.36 }, 0x246363)
const brass = tint({ ...enamel, metal: 0.86, rough: 0.248 }, 0xe9aa5d)
const coral = tint({ ...enamel, metal: 0.26 }, 0x9b2717)
const glaze = tint({ ...enamel, density: 10 }, 0x3e8581)
const glass = { ...enamel, kind: Kind.glass, fx: FX.pane, trace: false, rough: 0.092 }
const light = { ...enamel, fx: FX.lamp, trace: false }
const base: V3 = [0, 0, 0]
const w = new World({
  directional: true,
  hybrid: true,
  contactRadius: 0.32,
  sun: { direction: [-0.839, 0.665, -0.34], energy: [11, 8.35, 5.43], sky: [0.88, 1.3, 1.85] },
  shadow: { target: [0, 2.4, 0], width: 25, height: 22 },
  reflections: [{ position: [0.62, 1.9, 1.72], bounds: [-6, 0, -9, 6, 8, 9] }],
  grid: { origin: [-6.75, -0.1, -9.6], spacing: 0.46, size: [31, 20, 43] },
  mirrors: [0],
  lights: [],
  lamps: [],
  dustVolumes: [[-5.8, 0, -8, 5.8, 7.4, 8]],
  fog: [0.056, 0.077, 0.11],
  skyColor: [0.27, 0.64, 1.38],
})
// Long workshop, west-facing sawtooth glazing, clerestory trusses.
w.floor(floor, base, 12, 18)
w.collider([0, -0.106, 0], [12, 0.212, 18])
w.panel(wall, [-6, 7.6, -9], [12, 0, 0], [0, 0, 18])
for (const sign of [-1, 1]) {
  w.at([0, 0, 9 * sign], sign < 0 ? 0 : Math.PI, () => {
    w.box(wall, [0, 3.8, -0.138], [12, 7.6, 0.276], true)
    for (const x of [-4, 0, 4])
      w.at([x, 0, 0.03], 0, () => {
        tilePanel(w, {
          p: [-2, 0.01, 0.054],
          u: [4, 0, 0],
          v: [0, 2.31, 0],
          count: [14, 8],
          face: glaze,
          grout: dark,
          core: cement,
          damage: 0.25,
          radius: 0.006,
          depth: 0.014,
        })
        for (const y of [0.09, 2.31]) w.box(brass, [0, y, 0.09], [4, 0.054, 0.084])
        for (const s of [-1, 1]) w.box(green, [s * 1.954, 4.67, 0.022], [0.178, 6, 0.22])
        w.rod(dark, [0, 7.54, 0.87], [0, 4.15, 0.87], 0.019)
        w.lathe(
          green,
          [0, 4, 0.87],
          [
            [0.0, 0.37],
            [0.174, 0.195],
            [0.334, 0.128],
          ],
          18,
        )
        w.ellipsoid(light, [0, 3.922, 0.87], [0.145, 0.116, 0.145])
        w.config.lamps!.push({ position: w.point([0, 3.82, 0.87]), color: [5.6, 2.41, 0.7], range: 6 })
      })
  })
  w.at([sign * 6, 0, 0], sign < 0 ? Math.PI / 2 : -Math.PI / 2, () => {
    w.box(wall, [0, 0.64, -0.06], [18, 1.28, 0.19], true)
    w.box(wall, [0, 7.106, -0.06], [18, 0.987, 0.19])
    for (let i = 0; i < 6; i++)
      w.at([(i - 2.5) * 3, 0, 0], 0, () => {
        w.front(glass, [0, 3.948, 0], 2.996, 5.36)
        for (let j = 0; j < 4; j++)
          w.box(dark, [j * 0.752 - 1.5, 3.98, 0.034], [j === 0 ? 0.139 : 0.038, 5.44, 0.106])
        for (let j = 0; j < 6; j++) w.box(dark, [0, 1.28 + 1.068 * j, 0.053], [3, 0.046, 0.128])
        w.box(green, [0, 1.29, 0.085], [3, 0.11, 0.31])
        w.collider([0, 3.89, 0.01], [3, 5.5, 0.143])
      })
    for (let i = 0; i < 4; i++) {
      const h = 4.95 + i * 0.328
      w.rod(i < 2 ? brass : green, [-8.9, h, 0.393], [8.9, h, 0.393], 0.134, 14)
      for (let j = -4; j <= 4; j++) w.rod(dark, [j * 2 - 0.061, h, 0.393], [j * 2 + 0.061, h, 0.393], 0.16, 12)
    }
  })
}
for (let j = -2; j <= 2; j++) {
  const z = j * 3.48
  for (const sign of [-1, 1]) {
    const x = sign * 5.48
    w.box(green, [x, 3.73, z], [0.294, 7.46, 0.232], true)
    w.box(dark, [x, 0.42, z], [0.489, 0.84, 0.442])
    w.beam(green, [x, 4.21, z], [sign * 2.7, 6.638, z], 0.165)
    for (let i = 0; i < 10; i++) {
      w.rod(brass, [x, 0.89 + i * 0.363, z + 0.102], [x, 0.89 + i * 0.363, z + 0.131], 0.027, 6)
    }
  }
  for (const y of [6.63, 7.328]) w.box(green, [0, y, z], [11.3, 0.16, 0.18])
  for (let i = 0; i < 11; i++)
    w.beam(dark, [i - 5.5, i % 2 ? 7.3 : 6.62, z], [i - 4.5, i % 2 ? 6.62 : 7.3, z], 0.101)
}
// A preserved steam compressor. Only the flywheel and governor rotate.
w.at([0, 0, -2], 0, () => {
  w.bevelBox({ ...wall, density: 9 }, [0, 0.34, -0.88], [4.3, 0.68, 2.86], 0.05, 2, true)
  w.bevelBox(green, [0, 0.782, -0.83], [4.14, 0.203, 2.73], 0.053, 2)
  w.collider([0, 1.741, -0.39], [4.52, 3.447, 3.8])
  for (const s of [-1, 1]) {
    w.rod(green, [s * 1.652, 0.862, -0.77], [s * 0.463, 2.61, -0.77], 0.412, 12, 0.253)
    w.rod(brass, [s * 1.671, 0.85, -0.394], [s * 0.46, 2.61, -0.394], 0.085, 16)
  }
  w.rod(chrome, [0, 2.542, -2.76], [0, 2.542, 1.53], 0.197, 24)
  w.rod(green, [0, 2.542, -1.34], [0, 2.542, -0.331], 0.679, 24)
  for (const z of [-1.34, -0.32]) w.ring(brass, [0, 2.542, z], Z, 0.631, 0.061, 30, 8)
})
w.model('flywheel', () => {
  w.ring(coral, base, Z, 1.969, 0.221, 96, 12)
  for (const z of [-0.166, 0.166]) {
    w.ring(brass, [0, 0, z], Z, 1.997, 0.059, 84, 8)
    w.ring(dark, [0, 0, z], Z, 1.821, 0.043, 84, 6)
  }
  for (let i = 0; i < 10; i++)
    w.at(
      base,
      0,
      () => {
        w.bevelBox(coral, [0, 1.046, 0], [0.195, 1.69, 0.251], 0.048, 2)
        w.bevelBox(brass, [0, 1.076, 0.125], [0.037, 1.3, 0.026], 0.011)
        w.rod(chrome, [0, 1.999, 0.167], [0, 1.999, 0.242], 0.064, 8)
      },
      0,
      (i * TAU) / 10,
    )
  w.rod(coral, [0, 0, -0.293], [0, 0, 0.288], 0.449, 32)
  w.ring(brass, [0, 0, 0.288], Z, 0.388, 0.058, 32, 8)
  w.ellipsoid(chrome, [0, 0, 0.309], [0.288, 0.288, 0.137], 24, 12)
})
for (const x of [-3.61, 3.61]) {
  for (const z of [-5.95, -3.29, -0.61]) {
    w.at([x, 0, z], 0, () => {
      w.lathe(
        green,
        base,
        [
          [0, 0.99],
          [0.21, 0.99],
          [0.37, 0.854],
          [3.32, 0.851],
          [3.57, 0.733],
          [3.77, 0.423],
          [3.84, 0.153],
        ],
        32,
      )
      w.collider([0, 1.91, 0], [1.73, 3.82, 1.73])
      for (const y of [0.32, 0.65, 2.97, 3.347]) w.ring(brass, [0, y, 0], Y, 0.862, 0.048, 30, 6)
      w.rod(chrome, [0, 3.79, 0], [0, 5.23, 0], 0.144, 18)
      w.rod(dark, [0, 1.66, 0.746], [0, 1.66, 0.94], 0.336, 24)
      w.ring(brass, [0, 1.66, 0.927], Z, 0.352, 0.052, 28, 8)
      w.disc(enamel, [0, 1.66, 0.951], Z, 0.306, 26)
      for (let i = -9; i <= 9; i++)
        w.at(
          [0, 1.66, 0.967],
          0,
          () => {
            w.box(dark, [0, 0.253, 0], [0.014, i % 3 ? 0.041 : 0.076, 0.017])
          },
          0,
          i * 0.241,
        )
      w.rod(coral, [0, 1.66, 0.991], [0.17, 1.746, 0.99], 0.018)
      w.ring(coral, [0.441, 0.97, 0.94], Z, 0.279, 0.026, 24, 7)
      for (let k = 0; k < 5; k++)
        w.rod(
          coral,
          [0.441, 0.97, 0.925],
          [0.441 + 0.275 * Math.cos((k * TAU) / 5), 0.97 + 0.275 * Math.sin((k * TAU) / 5), 0.941],
          0.019,
        )
      w.rod(chrome, [0.441, 0.97, 0.576], [0.441, 0.97, 1.035], 0.054)
    })
  }
  w.rod(brass, [x, 5.25, -8.5], [x, 5.25, 2.57], 0.183, 24)
  w.box(deck, [x, 0.121, 5.88], [2.78, 0.242, 5.29], true)
  for (let i = 0; i < 4; i++) {
    const z = 4.24 + i * 1.062
    w.box(green, [x, 0.671, z], [2.33, 0.827, 0.91], true)
    w.box(deck, [x, 1.116, z], [2.391, 0.072, 0.939])
    reliefPatch(w, shale, {
      p: [x - 1.161, 1.21, z + 0.443],
      u: [2.32, 0, 0],
      v: [0, 0, -0.891],
      cells: [56, 22],
      sample: ridge,
    })
  }
}
for (const x of [-2.267, 2.267]) {
  w.rod(brass, [x, 0.109, 1.56], [x, 0.109, 6.444], 0.077, 12)
  w.rod(chrome, [x, 0.027, 1.54], [x, 0.931, 1.54], 0.089, 12)
  w.ring(dark, [x, 0.905, 1.54], Y, 0.085, 0.023, 12, 5)
}
w.at([-3.78, 0, 2.324], 0, () => {
  w.box(dark, [0, 1.514, 0], [3.15, 0.06, 0.062])
  w.front(glass, [0, 1.94, 0], 3.1, 3.86)
  w.collider([0, 1.94, 0], [3.12, 3.88, 0.06])
  for (const s of [-1, 1]) w.box(dark, [1.55 * s, 1.94, 0], [0.068, 3.88, 0.062])
})
await pack(w, 'foundry', library)
