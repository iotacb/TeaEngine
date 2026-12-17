import {
  FX,
  Kind,
  TAU,
  clamp,
  material,
  mix,
  random,
  shade,
  tint,
  type Material,
  type V3,
  type World,
} from '@tea-engine/core/author'

// Build in local space with the water along -Z. Long fractured ridges,
// shorter gullies and submerged shoulders all share one continuous slope.
export function headland(
  w: World,
  rock: Material,
  foliage: number,
  seed: number,
  width: number,
  depth: number,
  height: number,
  trees: number,
) {
  const rng = random(seed)
  const offset = rng(0, 79)
  const slope = (u: number, v: number): V3 => {
    const x = (u - 0.5) * width,
      z = (0.5 - v) * depth
    const a = offset + x * 0.22 + 0.067 * z,
      b = 0.17 * z + 0.14 * x + 0.41 * Math.sin(x * 0.48)
    const fold = 1 - Math.abs(Math.sin(a + Math.sin(b))) * 0.23
    const peak = 0.61 + 0.27 * Math.sin(a * 0.47 + 0.33) + 0.078 * Math.cos(x * 0.51 - z * 0.26)
    const ridge = 1 - Math.abs(v - 0.36 - 0.073 * Math.cos(a * 0.38)) ** 1.24 * 1.84
    const shoulder = Math.sin(Math.PI * clamp(u)) ** 0.61
    const stone =
      0.51 * Math.sin(2.4 * a + b) * Math.cos(0.8 * z) +
      0.23 * Math.cos(1.8 * x + z) +
      0.12 * Math.sin(3.71 * x - z * 1.25)
    return [
      x,
      height * shoulder * peak * fold * ridge + stone - 1.6,
      z + 1.6 * Math.sin(a) + 0.47 * Math.sin(2.3 * b),
    ]
  }
  const crag = {
    ...rock,
    trace: false,
    castContact: false,
    density: 0,
    finish: { normalScale: 0.91, roughnessScale: 1.55 },
  }
  const begin = w.faces.length,
    base = w.point([0, 0, 0])[1]
  w.drape(crag, Math.ceil(width * 1.47), 19, slope, [width / 4, depth / 3.2])
  for (let i = begin; i < w.faces.length; i++) {
    const f = w.faces[i],
      y = f.p[0][1] - base
    const ledge = Array.isArray(f.n[0]) ? f.n[0][1] : 0
    const grass = clamp(ledge * 1.9 - 0.72) * clamp((9 - y) * 0.22)
    const snow = clamp((y - 13.6) * 0.32 + ledge * 0.65 - 0.33)
    const shade = clamp(0.39 + y * 0.067, 0.29, 0.86)
    const stone = mix([0.065, 0.105, 0.14], crag.tint, shade)
    f.mat = { ...crag, tint: mix(mix(stone, [0.14, 0.29, 0.19], grass), [0.91, 0.96, 1], snow) }
  }
  // Two intersecting views per conifer. Vary their rotation and crown
  // widths in small stands so the skyline also works in a mirror.
  const pine = material(foliage, 0xffffff, 1, {
    kind: Kind.cutout,
    fx: FX.leaf,
    trace: false,
    castContact: false,
    rect: [0, 0, 0.5, 1],
  })
  for (let i = 0; i < trees; i++) {
    const u = rng(0.057, 0.943),
      v = rng(0.36, 0.86)
    const stand = rng(0.81, 1.94)
    for (let j = 0; j < 11; j++) {
      const p = slope(u + rng(-0.039, 0.039), v + rng(-0.084, 0.084))
      if (p[1] < -0.06 || p[1] > Math.min(height * 0.72, 9.1)) continue
      const h = stand * rng(0.54, 1.23),
        r = h * rng(0.23, 0.44),
        yaw = rng(0, Math.PI)
      const needles = shade(pine, rng(0.42, 0.89)),
        lean = rng(-0.13, 0.13) * h
      for (const a of [yaw, yaw + Math.PI * 0.5])
        w.at(p, a, () =>
          w.face(
            needles,
            [
              [-r, -0.24, 0],
              [r, -0.24, 0],
              [r + lean, h, 0],
              [-r + lean, h, 0],
            ],
            undefined,
            [
              [-0.64, 0, 0.77],
              [0.64, 0, 0.77],
              [0.54, 0.56, 0.63],
              [-0.54, 0.56, 0.63],
            ],
          ),
        )
    }
  }
}

// A branching crown outside the glazing. Opaque wood and alpha-tested
// sprigs cast dappled sun, without putting solid leaf cards in the GI bake.
export function alder(w: World, wood: Material, foliage: number, seed: number) {
  const rng = random(seed)
  const timber = tint({ ...wood, density: 0, scale: [0.41, 1.73], rough: 0.84 }, 0x594638)
  const tips = material(foliage, 0xffffff, 1, {
    kind: Kind.cutout,
    fx: FX.canopy,
    trace: false,
    castContact: false,
    rect: [0.5, 0, 0.5, 0.5],
  })
  const top: V3 = [rng(-0.32, 0.32), rng(3.54, 4.2), 0.18]
  const trunk = (t: number): V3 => [
    top[0] * t + 0.095 * Math.sin(t * 7),
    -0.1 + t * top[1],
    top[2] * t + 0.07 * Math.cos(t * 9),
  ]
  for (let i = 0; i < 8; i++) {
    const radius = (t: number) => 0.201 - 0.012 * t + 0.053 * Math.exp(-t * 1.6)
    w.rod(timber, trunk(i / 8), trunk((i + 1) / 8), radius(i), 11, radius(i + 1))
  }
  for (let i = 0; i < 20; i++) {
    const yaw = 2.4 * i,
      r = rng(0.83, 1.94)
    const p = trunk(0.39 + (0.61 * i) / 19)
    const q: V3 = [p[0] + r * Math.cos(yaw), p[1] + rng(0.41, 1.29), p[2] + r * Math.sin(yaw)]
    const elbow = mix(p, q, 0.56),
      bend = mix(p, q, 0.26)
    elbow[1] += rng(-0.19, 0.25)
    bend[0] += rng(-0.083, 0.082)
    bend[1] += 0.14
    w.rod(timber, p, bend, 0.074, 7, 0.062)
    w.rod(timber, bend, elbow, 0.062, 7, 0.046)
    w.rod(timber, elbow, q, 0.046, 6, 0.018)
    for (let j = 0; j < 10; j++) {
      const a = yaw + j * 2.39
      const start = j % 4 === 0 ? elbow : q
      const t: V3 = [
        start[0] + rng(0.28, 0.92) * Math.sin(a),
        start[1] + rng(-0.15, 0.66),
        start[2] + rng(0.21, 0.89) * Math.cos(a),
      ]
      w.rod(timber, start, t, 0.019, 4, 0.008)
      const width = rng(0.43, 0.88),
        height = rng(0.69, 1.63)
      w.at(
        t,
        a,
        () =>
          w.face(shade(tips, rng(0.68, 1)), [
            [-width, 0, 0],
            [width, 0, 0],
            [width, height, 0.17],
            [-width, height, 0.17],
          ]),
        rng(0.18, 1.09),
        rng(-0.57, 0.57),
      )
    }
  }
  for (let i = 0; i < 58; i++) {
    const p: V3 = [rng(-0.85, 0.56), -0.06, rng(-3.74, 3.8)]
    const r = 0.57 + 0.22 * Math.sin(2.48 * p[2]) + 0.08 * Math.sin(4 * p[2])
    w.at(
      p,
      rng(0, TAU),
      () =>
        w.face(shade(tips, rng(0.33, 0.86)), [
          [-r, 0, 0],
          [r, 0, 0],
          [r, 1.36 * r, 0.12],
          [-r, 1.36 * r, 0.12],
        ]),
      rng(-0.6, 0.6),
    )
  }
}

// Broad leaves use continuous curved normals, folded margins and a
// central rib. Each planter has a different spiral of old and new growth.
export function fan(w: World, layer: number, seed: number, scale: number) {
  const rng = random(seed)
  const blade = material(layer, 0xffffff, 1, {
    fx: FX.leaf,
    rough: 0.54,
    finish: { clearcoat: 0.13, coatRoughness: 0.29 },
  })
  for (let i = 0; i < 23; i++) {
    const age = i / 22,
      length = scale * rng(1.01, 1.68),
      lean = scale * (0.18 + 0.73 * age) * rng(0.81, 1.25)
    const twist = rng(-0.74, 0.74),
      curl = rng(0.62, 1.05) * age,
      width = scale * rng(0.08, 0.169)
    const m = shade(tint(blade, [0x97dfa0, 0xdbe695, 0x71a883, 0xb2c686][i % 4]), rng(0.73, 1))
    w.at([0, 0, 0], TAU * 0.382 * i, () => {
      w.drape(
        m,
        4,
        9,
        (u, t) => {
          const span = width * (0.036 + Math.sin(Math.PI * t) ** 0.66) * (2 * u - 1)
          const roll = twist * t + 0.37 * Math.sign(span)
          const rise = length * (1.63 * t - 0.63 * t * t - curl * t ** 3)
          return [
            span * Math.cos(roll) + 0.1 * twist * t * t,
            rise + span * Math.sin(roll),
            0.066 + lean * t ** 1.32,
          ]
        },
        (u, t) => [0.51 + 0.48 * u, 0.99 - 0.48 * t],
      )
    })
  }
}
