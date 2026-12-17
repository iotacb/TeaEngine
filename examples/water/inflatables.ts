import {
  FX,
  Kind,
  TAU,
  norm,
  random,
  tint,
  Y,
  Z,
  type Material,
  type World,
  type V3,
} from '@tea-engine/core/author'
import { ballRadius } from './drift-layout'
import { rideOns } from './ride-ons'

// Welded vinyl panels. The narrow lips follow the actual curved seams,
// so they pick up a moving highlight in both direct light and reflections.
export function inflatables(w: World, base: Material, printLayer: number) {
  const film = {
    ...base,
    rough: 0.21,
    finish: {
      name: 'Vinyl',
      clearcoat: 0.71,
      coatRoughness: 0.11,
      wetness: 0.29,
      wetDarkening: 0.03,
      wetRoughness: 0.092,
    },
  }
  const white = tint(film, 0xfffcf1),
    navy = tint(film, 0x0b3456),
    gold = tint(film, 0xffb429)
  const coral = tint(film, 0xeb4d35),
    sea = tint(film, 0x17a599),
    rose = tint(film, 0xf5678a)
  const valve = (p: V3) => {
    const [x, y, z] = p
    w.rod(white, [x, y - 0.003, z], [x, y + 0.008, z], 0.017, 12, 0.014)
    w.disc(navy, [x, y + 0.009, z], Y, 0.009, 12)
  }
  for (const [id, palette] of [
    ['ball', [coral, white, sea, white]],
    ['sunball', [gold, white, navy, white, rose, white]],
  ] as const) {
    w.model(id, () => {
      const count = id === 'ball' ? 8 : 6
      for (let i = 0; i < count; i++) {
        const point = (u: number, v: number): V3 => {
          const a = (TAU * (u + i)) / count,
            b = Math.PI * (v - 0.5)
          const r = ballRadius * (1 - 0.016 * Math.exp(-42 * Math.min(u, 1 - u)))
          return [r * Math.sin(a) * Math.cos(b), r * Math.sin(b), r * Math.cos(a) * Math.cos(b)]
        }
        w.drape(palette[i % palette.length], 8, 18, point)
      }
      for (const s of [-1, 1]) w.disc(navy, [0, s * (ballRadius - 0.002), 0], [0, s, 0], 0.041, 24)
      valve([0, ballRadius, 0])
    })
  }
  for (const [id, body, stripe] of [
    ['buoy', coral, white],
    ['mint', sea, gold],
    ['pink', rose, navy],
  ] as const) {
    w.model(id, () => {
      const profile = (a: number, b: number): V3 => {
        const r = 0.368 + 0.133 * Math.cos(b)
        return [r * Math.sin(a), 0.128 * Math.sin(b), r * Math.cos(a)]
      }
      for (let i = 0; i < 16; i++) {
        const band = i % 4 === 0
        w.drape(band ? stripe : body, 5, 20, (u, v) => profile((TAU * (u + i)) / 16, v * TAU))
        if (band || i % 4 === 1) {
          const a = (TAU * (i + (band ? 0.09 : -0.09))) / 16
          w.tube(
            white,
            Array.from({ length: 20 }, (_, j) => profile(a, (j * TAU) / 20)),
            0.0027,
            4,
            true,
          )
        }
      }
      w.ring(body, [0, 0, 0], Y, 0.501, 0.004, 72, 5)
      w.ring(stripe, [0, 0, 0], Y, 0.235, 0.003, 64, 5)
      valve([0, 0.128, 0.368])
    })
  }
  w.model('lounger', () => {
    for (let i = -2; i <= 2; i++) {
      const mat = [navy, sea, white, gold, coral][i + 2]
      const x = 0.164 * i
      w.ellipsoid(mat, [x, 0, 0], [0.091, 0.089, 0.932], 24, 16)
      for (const s of [-1, 1]) {
        for (const z of [0.58, 0.627]) w.ring(white, [x, 0, s * z], Z, 0.069, 0.009, 18, 6)
      }
    }
    w.ellipsoid(gold, [0, 0.104, -0.646], [0.421, 0.114, 0.205], 36, 12)
    w.ring(white, [0, 0.104, -0.646], Y, 0.14, 0.006, 24, 5)
    valve([0.327, 0.086, 0.2])
  })
  rideOns(w, film, printLayer, valve)

  w.model('crystal', () => {
    // A thin rose-tinted shell. Both the upper and lower halves transmit
    // the pool, with an opaque weld, valve and foil confetti inside.
    const shell = tint(
      {
        ...base,
        trace: false,
        kind: Kind.glass,
        fx: FX.pane,
        rough: 0.064,
        finish: {
          name: 'Clear vinyl',
          ior: 1.46,
          thickness: 0.004,
          absorptionDistance: 0.013,
          transmission: 0.919,
          frost: 0.026,
          normalScale: 0.18,
        },
      },
      0xff87a2,
    )
    const point = (a: number, b: number, d = 1): V3 => {
      const r = 0.4 + 0.146 * Math.cos(b) * d
      return [r * Math.sin(a), 0.14 * Math.sin(b) * d, r * Math.cos(a)]
    }
    const normal = (a: number, b: number) =>
      norm([Math.sin(a) * Math.cos(b), (Math.sin(b) * 0.146) / 0.14, Math.cos(a) * Math.cos(b)])
    // The bottom sheet has a stronger dye. Both sheets share the same
    // optical controls and meet at the weld with a continuous normal.
    for (const [i, sheet] of [shell, tint(shell, 0xff456d)].entries()) {
      w.grid(
        sheet,
        88,
        12,
        (u, v) => point(u * TAU, (i + v) * Math.PI),
        (u, v) => normal(u * TAU, (i + v) * Math.PI),
      )
    }
    for (const radius of [0.254, 0.546]) {
      w.ring(rose, [0, 0, 0], Y, radius, 0.0055, 88, 6)
      w.ring(white, [0, 0.008, 0], Y, radius, 0.0025, 88, 5)
    }
    // Narrow, paired pinstripes describe the curve of the clear chamber
    // when the colour behind the ring matches the water in front of it.
    for (let i = 0; i < 4; i++) {
      const a = (TAU * (i + 0.5)) / 4
      for (const [offset, color] of [
        [-0.037, rose],
        [0.037, white],
      ] as const) {
        w.tube(
          color,
          Array.from({ length: 13 }, (_, j) => point(a + offset, (j * Math.PI) / 12)),
          0.0035,
          5,
        )
      }
    }
    const foil = tint({ ...base, metal: 0.78, rough: 0.24 }, 0xffc073)
    const pick = random(0x71b9)
    for (let i = 0; i < 110; i++) {
      const a = pick(0, TAU),
        b = pick(-Math.PI, 0.57)
      w.disc([foil, white, rose, foil][i % 4], point(a, b, 0.93), normal(a, b), pick(0.005, 0.013), 6)
    }
    valve([0, 0.14, 0.4])
  })
}
