import { TAU, X, Y, tint, type Material, type SurfaceUV, type V3, type World } from '@tea-engine/core/author'

// A sequence of inflated cross sections, measured in metres along a
// chamber. Local +Z points towards the nose, fin tip or foot.
type Section = [z: number, widthRadius: number, heightRadius: number, y: number, x?: number]

function chamber(w: World, mat: Material, sections: Section[], print?: SurfaceUV) {
  const count = sections.length - 1
  const rows = count * (print ? 5 : 3)
  const surface = (u: number, t: number): V3 => {
    const i = Math.min(count - 1, Math.floor(t * count))
    const f = t * count - i
    const sample = (k: number) => {
      const a = sections[Math.max(0, i - 1)][k] ?? 0
      const b = sections[i][k] ?? 0
      const c = sections[i + 1][k] ?? 0
      const d = sections[Math.min(count, i + 2)][k] ?? 0
      // Catmull-Rom interpolation keeps each specified section on the skin.
      return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)))
    }
    const a = TAU * (u - 0.25)
    return [sample(4) + sample(1) * Math.cos(a), sample(3) + sample(2) * Math.sin(a), sample(0)]
  }
  w.drape(mat, print ? 40 : 16, rows, surface, print)
  return surface
}

// The left and right flanks meet along the underside and spine. Map the
// printed ink by actual length so a tapered nose can't stretch the face.
function skin(row: number): SurfaceUV {
  return (u, _, p) => [(512 + 460 * p[2]) / 1024, (512 * row + 16 + 960 * Math.abs(u - 0.5)) / 1024]
}

// Sweep the opposite fins or legs from the body outwards. Keep the winding
// right-handed on both sides, including the small welded perimeter lips.
function pair(w: World, mat: Material, sections: Section[], lip: Material) {
  for (const s of [-1, 1]) {
    w.axes([0, 0, 0], [0, 0, -s], Y, [s, 0, 0], () => {
      const mirrored = sections.map(([x, r, h, y, z = 0]): Section => [x, r, h, y, -s * z])
      const surface = chamber(w, mat, mirrored)
      const n = (sections.length - 1) * 3
      for (const u of [0.25, 0.75])
        w.tube(
          lip,
          Array.from({ length: n + 1 }, (_, i) => surface(u, i / n)),
          0.0035,
          5,
        )
    })
  }
}

// A rubber handhold and its heat-welded feet. A slope follows the pitch
// of the vinyl at the mounting points.
function grip(w: World, rubber: Material, p: V3, yaw: number, pitch = 0) {
  w.at(
    p,
    yaw,
    () => {
      for (const s of [-1, 1]) {
        w.ellipsoid(rubber, [0, 0, s * 0.092], [0.047, 0.015, 0.048], 16, 8)
        w.rod(rubber, [0, 0, s * 0.092], [0, 0.032, s * 0.092], 0.023, 12, 0.017)
      }
      w.tube(
        rubber,
        [
          [0, 0.013, -0.092],
          [0, 0.056, -0.092],
          [0, 0.073, -0.087],
          [0, 0.082, -0.074],
          [0, 0.086, -0.052],
          [0, 0.086, 0.052],
          [0, 0.082, 0.074],
          [0, 0.073, 0.087],
          [0, 0.056, 0.092],
          [0, 0.013, 0.092],
        ],
        0.015,
        10,
      )
    },
    pitch,
  )
}

export function rideOns(w: World, film: Material, printLayer: number, valve: (p: V3) => void) {
  const printed = tint({ ...film, layer: printLayer }, 0xffffff)
  const ink = tint(film, 0x091525)
  const rubber = tint({ ...film, rough: 0.43, finish: { clearcoat: 0.12 } }, 0x172125)
  const lime = tint(film, 0x82d60d)
  const leaf = tint(film, 0x267d21)
  const yellow = tint(film, 0xceef38)

  w.model('whale', () => {
    const body = chamber(
      w,
      printed,
      [
        [-0.93, 0, 0, 0.184],
        [-0.857, 0.101, 0.063, 0.17],
        [-0.742, 0.118, 0.089, 0.15],
        [-0.569, 0.154, 0.132, 0.093],
        [-0.334, 0.243, 0.189, 0.035],
        [-0.088, 0.301, 0.22, 0.025],
        [0.145, 0.32, 0.239, 0.05],
        [0.373, 0.311, 0.257, 0.093],
        [0.569, 0.285, 0.255, 0.112],
        [0.731, 0.237, 0.221, 0.115],
        [0.846, 0.175, 0.16, 0.089],
        [0.922, 0.099, 0.085, 0.066],
        [0.951, 0, 0, 0.057],
      ],
      skin(0),
    )
    // Tail flukes sweep away from the raised tail stock.
    pair(
      w,
      ink,
      [
        [0, 0.09, 0.06, 0.169, -0.838],
        [0.103, 0.138, 0.064, 0.175, -0.824],
        [0.195, 0.124, 0.054, 0.184, -0.858],
        [0.305, 0.084, 0.043, 0.195, -0.916],
        [0.399, 0.039, 0.025, 0.21, -0.991],
        [0.439, 0, 0, 0.218, -1.036],
      ],
      ink,
    )
    pair(
      w,
      ink,
      [
        [0.198, 0.097, 0.038, 0.003, 0.271],
        [0.293, 0.134, 0.069, -0.01, 0.23],
        [0.415, 0.124, 0.059, -0.036, 0.136],
        [0.542, 0.083, 0.05, -0.048, -0.002],
        [0.611, 0.044, 0.026, -0.036, -0.074],
        [0.642, 0, 0, -0.021, -0.11],
      ],
      ink,
    )
    // The thin trailing edge of the dorsal fin hooks back towards the tail.
    w.axes([0, 0, 0], X, [0, 0, -1], Y, () =>
      chamber(w, ink, [
        [0.162, 0.08, 0.191, 0.102],
        [0.237, 0.087, 0.179, 0.107],
        [0.33, 0.067, 0.124, 0.115],
        [0.456, 0.049, 0.091, 0.149],
        [0.563, 0.032, 0.066, 0.213],
        [0.643, 0.017, 0.031, 0.286],
        [0.668, 0, 0, 0.324],
      ]),
    )
    for (const s of [-1, 1]) grip(w, rubber, [s * 0.136, 0.321, 0.423], 0, -0.105)
    valve(body(0.5, 0.28))
  })

  w.model('crocodile', () => {
    const body = chamber(
      w,
      printed,
      [
        [-1.063, 0, 0, 0.063, 0.211],
        [-0.996, 0.054, 0.042, 0.042, 0.176],
        [-0.852, 0.096, 0.069, 0.023, 0.084],
        [-0.669, 0.144, 0.083, 0.016, 0.018],
        [-0.441, 0.225, 0.124, 0.015],
        [-0.236, 0.274, 0.14, 0.012],
        [0.025, 0.293, 0.156, 0.016],
        [0.217, 0.264, 0.14, 0.033],
        [0.37, 0.193, 0.139, 0.085],
        [0.508, 0.206, 0.164, 0.119],
        [0.638, 0.184, 0.119, 0.122],
        [0.809, 0.166, 0.089, 0.114],
        [0.922, 0.171, 0.096, 0.126],
        [0.995, 0.106, 0.066, 0.124],
        [1.018, 0, 0, 0.12],
      ],
      skin(1),
    )

    // Inflated limbs, each with a rounded web and three lobes at the toe.
    for (const end of [-1, 1]) {
      pair(
        w,
        lime,
        [
          [0.162, 0.075, 0.05, 0.01, end * 0.24],
          [0.256, 0.101, 0.074, 0.009, end * 0.253],
          [0.346, 0.091, 0.061, 0.013, end * 0.278],
          [0.398, 0.079, 0.055, -0.003, end * 0.35],
          [0.468, 0.086, 0.046, -0.024, end * 0.403],
          [0.506, 0.062, 0.032, -0.021, end * 0.413],
          [0.537, 0, 0, -0.016, end * 0.419],
        ],
        yellow,
      )
      for (const s of [-1, 1]) {
        for (const i of [-1, 0, 1])
          w.at(
            [s * (i === 0 ? 0.524 : 0.502), -0.021, end * (0.408 + i * 0.054)],
            s * (1.17 - 0.33 * i * end),
            () => {
              w.ellipsoid(lime, [0, 0, 0], [0.032, 0.029, 0.06], 12, 8)
            },
          )
        w.ellipsoid(leaf, [s * 0.346, 0.072, end * 0.285], [0.021, 0.006, 0.028], 12, 6)
      }
    }
    // Two rows of small air chambers along the spine and curled tail.
    for (const [z, y, x, r] of [
      [-0.899, 0.087, 0.112, 0.027],
      [-0.817, 0.096, 0.064, 0.032],
      [-0.716, 0.097, 0.023, 0.038],
      [-0.61, 0.111, 0.011, 0.044],
      [-0.49, 0.129, 0, 0.049],
      [-0.365, 0.143, 0, 0.054],
      [-0.237, 0.15, 0, 0.057],
      [-0.108, 0.158, 0, 0.057],
      [0.023, 0.166, 0, 0.056],
      [0.145, 0.162, 0, 0.048],
    ])
      for (const s of [-1, 1]) {
        w.at(
          [x + s * r * 1.12, y - 0.008, z],
          0,
          () => {
            w.ellipsoid(leaf, [0, 0, 0], [r * 0.67, r * 0.76, r], 12, 8)
          },
          -0.38,
        )
      }
    grip(w, rubber, [0, 0.162, 0.263], Math.PI * 0.5)
    valve(body(0.5, 0.28))
    for (const s of [-1, 1]) {
      w.at(
        [s * 0.116, 0.254, 0.51],
        s * 0.495,
        () => {
          w.ellipsoid(lime, [0, 0, 0], [0.086, 0.106, 0.087], 20, 14)
          w.ellipsoid(ink, [0, 0.01, 0.044], [0.068, 0.079, 0.056], 20, 12)
          w.ellipsoid(tint(film, 0xfffdcd), [0, 0.01, 0.049], [0.061, 0.073, 0.057], 20, 12)
          w.ellipsoid(tint(film, 0xffb414), [-s * 0.011, 0.01, 0.091], [0.044, 0.054, 0.022], 16, 12)
          w.ellipsoid(ink, [-s * 0.012, 0.01, 0.099], [0.035, 0.049, 0.02], 16, 12)
          w.ellipsoid(tint(film, 0xffffff), [-s * 0.004, 0.032, 0.115], [0.01, 0.012, 0.005], 12, 8)
        },
        -0.16,
      )
      w.at(
        [s * 0.071, 0.206, 0.89],
        s * 0.34,
        () => {
          w.ellipsoid(lime, [0, 0, 0], [0.043, 0.03, 0.046], 16, 8)
          w.ellipsoid(leaf, [0, 0.025, 0], [0.028, 0.01, 0.033], 12, 8)
          w.ellipsoid(ink, [0, 0.031, 0], [0.018, 0.006, 0.024], 12, 8)
        },
        0.13,
      )
    }
  })
}
