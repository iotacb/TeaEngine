import { clamp, material, random, shade, TAU, tint, type V3, type World } from '@tea-engine/core/author'
import { course, shore } from './stream'

const granite = material(2, 0x817767, 3.1, { albedo: [0.26, 0.235, 0.21] })
const slate = tint(granite, 0x46494a)
const wet = { ...tint(granite, 0x49453b), rough: 0.62 }
const gravel = material(2, 0xa99977, 1.4, { albedo: [0.32, 0.27, 0.22] })
const moss = material(1, 0x485d26, 2, { albedo: [0.14, 0.18, 0.055] })
const bark = material(0, 0x473527, 1.3, { albedo: [0.11, 0.09, 0.07] })
const needles = material(0, 0x24432b, 1.6, { albedo: [0.07, 0.13, 0.08] })

function channel(z: number) {
  let i = 1
  while (i < course.length - 1 && z >= course[i].z) i++
  const a = course[i - 1],
    b = course[i]
  const t = clamp((z - a.z) / (b.z - a.z))
  const x = a.x + t * (b.x - a.x)
  const width = a.width + t * (b.width - a.width)
  // Recess the cliff behind each free fall. Under the rapids the bed
  // descends gently enough for rocks to break through the current.
  const drop = a.y - b.y
  const y = a.y - drop * (drop > 1.5 ? Math.pow(t, 0.35) : t)
  return { x, y, width }
}

function elevation(x: number, z: number) {
  const d = shore(x, z)
  const rough = 0.31 * Math.sin(x * 1.47 + z) + 0.22 * Math.sin(x - 1.8 * z) + 0.5 * Math.sin(x * 0.52 - z * 0.64)
  const bank = clamp((d - 1) * 2.3, -0.68, 0.42) + rough * 0.085
  const hill = Math.max(0, d - 1.23) * (2.6 + rough + 1.2 * Math.cos(x * 0.7 + z * 0.39))
  if (z > -5.8) return bank + hill
  const c = channel(z + 0.24 * Math.sin(2.1 * x + 0.32 * z) + 0.13 * Math.sin(3.83 * x))
  const across = Math.abs(x - c.x)
  const side = across - c.width * 0.44
  const ridge = clamp((across - 4.8) / 2.5) * (1.3 + rough + 1.2 * Math.cos(x * 0.34 - z * 0.3))
  const valley =
    c.y -
    0.13 +
    rough * 0.11 +
    clamp((side + 0.28) * 0.71) * (1.52 + rough * 0.38) +
    ridge +
    0.55 * Math.max(0, -z - 20)
  const blend = clamp((-5.8 - z) / 1.42)
  return bank + hill + (Math.max(valley, (bank + hill) * clamp(side / 2.6) - 0.4) - bank - hill) * blend
}

export function mountain(w: World) {
  const rng = random(268)
  // Irregular triangulation with a fine shoreline and coarser outer slopes.
  let prev: V3[] = []
  for (let j = -62; j <= 36; j++) {
    const row: V3[] = []
    for (let i = -41; i <= 41; i++) {
      const x = (i + rng(-0.3, 0.3)) * (0.36 + Math.max(0, Math.abs(i) - 24) * 0.016)
      const z = (j + rng(-0.26, 0.26)) * 0.47
      const y = elevation(x, z)
      const p: V3 = [x, y + rng(-0.047, 0.047), z]
      const n = row.length
      if (prev.length && n) {
        const c = channel(z)
        const stream = z < -6.4 && Math.abs(x - c.x) < 1 + c.width * 0.5
        const mat = stream ? wet : y < 0.24 ? gravel : y > 6 || rng() < 0.13 ? granite : moss
        w.face(shade(mat, rng(0.82, 1.13)), [prev[n - 1], row[n - 1], p, prev[n]])
      }
      row.push(p)
    }
    prev = row
  }

  // Broad, sloping fracture planes, a narrower cap and a buried skirt.
  function rock(x: number, y: number, z: number, rx: number, h: number, rz: number, damp = false) {
    const mat = shade(damp ? wet : rng() < 0.3 ? slate : granite, rng(0.68, 1.29))
    const cap = !damp && y < 8 && rng() < 0.28 ? shade(moss, rng(0.53, 1.12)) : shade(mat, 1.12)
    const count = rx < 0.36 ? 5 : 8
    const rings: V3[][] = [[], [], []]
    const start = rng(0, TAU),
      slope = rng(-0.19, 0.19),
      lean = rng(-0.34, 0.34)
    for (let k = 0; k < count; k++) {
      const a = start + ((k + rng(-0.21, 0.21)) * TAU) / count
      const radius = rng(0.78, 1.14),
        dx = radius * Math.cos(a),
        dz = radius * Math.sin(a)
      const top = 1 + slope * dx + 0.15 * dz
      const b = rng(0.45, 0.84)
      rings[0].push([x + dx * rx, y - Math.max(h * 0.8, rx * 1.7), z + dz * rz])
      rings[1].push([x + (dx + lean * 0.56) * rx, y + h * rng(0.46, 0.83) * top, z + dz * rz])
      rings[2].push([x + (dx * b + lean) * rx, y + h * top, z + dz * b * rz])
    }
    // Erode a continuous downhill notch through the stone itself. Keep
    // prominent outcrops at the edges and a splitter at the last bend.
    const capPoint: V3 = [x + lean * rx, y + 1.02 * h, z]
    for (const p of [...rings.flat(), capPoint]) {
      if (p[2] > -6 || p[2] < -22.7 || Math.abs(p[0]) > 5) continue
      const c = channel(p[2])
      const bank = Math.max(0, Math.abs(p[0] - c.x) - 0.39 * c.width)
      const spur = Math.max(0, 1 - Math.hypot((p[0] + 0.58) * 0.98, (p[2] + 10.36) * 0.77))
      p[1] = Math.min(p[1], c.y + 0.04 + bank * 1.45 + spur * 0.56)
    }
    for (let k = 0; k < count; k++) {
      const next = (k + 1) % count
      for (let j = 0; j < 2; j++) {
        const a = rings[j],
          b = rings[j + 1]
        w.face(shade(mat, rng(0.84, 1.11)), [a[k], b[k], b[next], a[next]])
      }
      w.face(cap, [rings[2][k], capPoint, rings[2][next]])
    }
  }

  // The headwall rises in offset blocks on both sides of the ravine.
  for (const s of [-1, 1]) {
    for (let i = 0; i < 100; i++) {
      const z = rng(-24, -6.7),
        c = channel(z)
      const width = rng(0.56, 2.4)
      const gap = rng(0, 7)
      const x = s * (Math.max(3, c.x * s + 0.5 * c.width) + width + gap - 0.35)
      const h = width * rng(0.5, 1.8) + Math.max(0, -z - 15) * 0.1
      rock(x, elevation(x, z) - h * 0.52, z, width, h, width * rng(0.48, 1.1))
    }
    for (let i = 0; i < 60; i++) {
      const z = rng(-21.7, -6.4),
        c = channel(z)
      const r = rng(0.12, 0.69)
      const x = c.x + s * (c.width * 0.5 + r * 0.36 + rng(-0.31, 0.54))
      const ledge = s < 0 && z < -14 && z > -20 ? 1.45 : 0.93
      rock(x, c.y - r * ledge, z, r, r * rng(1.05, 1.84), r * 1.2, true)
    }
  }
  // Broken strata at each drop. Broad caps divide the flow into separate
  // curtains and individual rivulets without specifying their trajectories.
  for (const { x, y, z, width } of [course[1], course[3], course[5], course[7]]) {
    for (let i = -3; i <= 3; i++) {
      const r = width * 0.135
      rock(x + i * r * 1.72, y - rng(0.65, 0.93), z - rng(0.28, 0.66), r * 1.37, 0.82, rng(0.71, 1.22), true)
    }
    for (const s of [-1, 1]) {
      for (let i = 0; i < 4; i++)
        rock(x + s * (width * 0.5 + 1.12 + i * 0.13), y - i * 0.78, z + 0.54 + i * 0.17, 2.1, 0.77, 1.64, i > 1)
    }
  }
  for (const [x, y, z, r] of [
    [-0.58, 4.12, -10.36, 0.77],
    [2.68, 4.19, -10.1, 0.76],
    [-3.6, 0.48, -7.75, 1.41],
    [0.16, 0.75, -7.7, 0.85],
    [2.8, 0.77, -8.22, 0.8],
    [3.63, -0.05, -5.7, 1.35],
    [-2.9, -0.28, -5.45, 0.86],
  ]) {
    rock(x, y - r, z, r, 1.6 * r, 1.12 * r, true)
  }

  // Banks, isolated boulders and shingle bars. Leave the starting beach open.
  for (let i = 0; i < 334; i++) {
    const a = rng(0, TAU),
      d = rng(0.8, 1.42)
    const x = Math.cos(a) * d * 8.6,
      z = Math.sin(a) * d * 7.55
    if (z < -5.5 && Math.abs(x) < 4.65) continue
    const beach = z > 4 && Math.abs(x + 1.5) < 2.15
    const r = beach ? rng(0.05, 0.15) : 0.11 + 1.12 * rng() ** 3
    const y = elevation(x, z)
    const h = r * rng(0.54, 1.12)
    rock(x, y - h * 0.2, z, r, h, r * rng(0.65, 1.35), y < -0.08)
    if (h > 0.43) w.collider([x, y, z], [r * 1.39, h * 1.52, r * 1.4])
  }

  // Each fir has a tapering trunk and whorls of uneven, drooping boughs.
  function pine(x: number, z: number, h: number, close: boolean) {
    // Keep the head of the stream visible from the southern shore.
    if (z < -9 && x < 0) x = Math.min(x, -4.95)
    const y = elevation(x, z) - 0.42
    const leaf = shade(tint(needles, rng() < 0.4 ? 0x365335 : 0x183f32), rng(0.72, 1.27))
    w.rod(bark, [x, y, z], [x, y + h, z], h * 0.026, 6, 0.008)
    const tiers = close ? 12 : 7
    for (let j = 0; j < tiers; j++) {
      const t = j / tiers,
        radius = h * (0.19 - 0.16 * t) * rng(0.85, 1.16)
      const base = y + h * (0.15 + 0.78 * t)
      const top: V3 = [x, Math.min(y + h, base + 0.23 * h), z]
      const branches = close ? 13 : 7
      const ring: V3[] = []
      for (let i = 0; i < 2 * branches; i++) {
        const a = (i * Math.PI) / branches + j * 2.4
        const r = radius * (i % 2 ? rng(0.73, 1.17) : rng(0.18, 0.54))
        ring.push([x + r * Math.cos(a), base - r * rng(0.012, 0.49), z + r * Math.sin(a)])
      }
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i],
          b = ring[(i + 1) % ring.length]
        w.face(shade(leaf, rng(0.73, 1.27) * (0.84 + 0.42 * t)), [a, top, b])
      }
    }
  }
  for (let i = 0; i < 166; i++) {
    const x = rng(-20, 20),
      z = rng(-24, 14)
    if (shore(x, z) < 1.33 || Math.abs(x - channel(z).x) < 4.1 || (z < -14 && rng() < 0.63)) continue
    pine(x, z, rng(2.4, 7.6), z > -11 && Math.abs(x) < 14)
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 17; i++) {
      const x = s * rng(4.5, 10.2),
        z = rng(-10.4, -5.3)
      if (shore(x, z) > 1.1) pine(x, z, rng(2.8, 6.6), true)
    }
    for (let i = 0; i < 10; i++) pine(s * rng(2.8, 6), rng(-19, -11), rng(1.6, 4.7), false)
  }

  // Clumps of sedge along the waterline and flowers among the stones.
  w.lod(0.95, () => {
    for (let i = 0; i < 570; i++) {
      const angle = rng(0, TAU),
        d = rng(0.96, 1.42)
      const x = Math.cos(angle) * d * 8.6,
        z = Math.sin(angle) * d * 7.55
      if ((z > 4.8 && Math.abs(x + 1.5) < 1.1) || (z < -5 && Math.abs(x) < 3.3)) continue
      const y = elevation(x, z) - 0.056,
        h = rng(0.15, 0.65)
      const green = tint(moss, rng() < 0.5 ? 0x88993c : 0x637b31)
      for (let j = 0; j < 12; j++) {
        const a = rng(0, TAU),
          s = Math.sin(a),
          c = Math.cos(a)
        const u = x + s * h * 0.2,
          v = z + c * h * 0.2
        const p: V3 = [u + s * h * 0.55, y + h * rng(0.48, 1.3), v + c * h * 0.55]
        w.face(shade(green, rng(0.6, 1.46)), [
          [u + c * 0.024, y, v - s * 0.024],
          [u - c * 0.024, y, v + s * 0.024],
          p,
        ])
        if (j === 0 && y > 0.08 && rng() < 0.36) w.ellipsoid(tint(moss, 0xffc539), p, [0.046, 0.036, 0.046], 5, 3)
      }
    }
  })

  // Uneven ridges behind the headwall, with snow on the high shoulders.
  for (let i = 0; i < 3; i++) {
    let last: V3[] = []
    const snow = tint(granite, 0xe7f2ef)
    for (let j = 0; j <= 88; j++) {
      // The western ridge must end before the neighbouring bay. Sunlight
      // sees all spaces even when the main camera only sees the beach.
      const x = (j - 44) * (j < 44 ? 0.51 : 1),
        z = -31 - 12 * i + rng(-1.6, 1.6)
      const shoulder = i === 2 ? Math.max(0, 7 - Math.abs(x + 6) * 0.52) : 0
      const peak =
        13 + 6.7 * i + shoulder + 3.1 * Math.sin(x * 0.3 + i) + 2 * Math.cos(x * 0.52 + i * 0.74) + rng(-0.81, 0.81)
      const line: V3[] = [
        [x, -1, z + 11],
        [x, peak * 0.61, z + 6],
        [x, peak - rng(1, 4.7), z + 2.3],
        [x, peak, z],
      ]
      if (j) {
        for (let k = 0; k < 3; k++) {
          const mat = i && k === 2 && peak > 18 ? snow : tint(granite, 0x697478)
          w.face(mat, [last[k], line[k], line[k + 1], last[k + 1]])
        }
      }
      last = line
    }
  }
  // Shingle at the two banks and small shelves under the narrow bends.
  for (let i = 0; i < 30; i++) {
    const z = rng(-14.6, -10.9),
      x = rng(-3.9, -1.7)
    const r = rng(0.23, 1.06)
    rock(x, elevation(x, z) - r * 0.52, z, r, r * 1.08, r * 0.73)
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 85; i++) {
      const x = s * rng(3.2, 7.2),
        z = rng(-7.3, -3.1)
      const size = rng(0.06, 0.42)
      rock(x, elevation(x, z) - size * 0.4, z, size, size * rng(0.6, 1.35), size * 0.87)
    }
    for (let i = 0; i < 36; i++) {
      const z = rng(-16, -7.2),
        c = channel(z)
      const x = c.x + s * (c.width * 0.5 + rng(0.33, 1.17))
      const size = rng(0.21, 0.64)
      rock(x, elevation(x, z) - size * 0.5, z, size, size * rng(0.6, 1.16), size)
    }
  }
  // Exposed bands of bedrock support the lip and form lower shelves
  // where water can break up again before reaching the lake.
  function ledge(x: number, y: number, z: number, rx: number, rz: number, h: number) {
    const stone = shade(wet, rng(0.91, 1.35))
    const outline = [
      [-1, -0.53],
      [-0.75, -1],
      [0.78, -1],
      [1, -0.63],
      [0.94, 0.76],
      [0.54, 1],
      [-0.71, 0.91],
      [-1, 0.61],
    ]
    const slope = rng(-0.27, 0.23)
    const rings = [0, 0.14, 0.79, 1].map((t, j) =>
      outline.map(([u, v]): V3 => {
        const s = (j === 3 ? 0.86 : 1) + rng(-0.135, 0.145)
        return [x + rx * u * s, y + h * (t - 1) + u * slope - v * 0.055 + rng(-0.041, 0.041), z + rz * v * s]
      }),
    )
    for (let i = 0; i < outline.length; i++) {
      const k = (i + 1) % outline.length
      for (let j = 0; j < 3; j++) {
        const a = rings[j],
          b = rings[j + 1]
        w.face(shade(stone, (j === 0 ? 0.58 : 1) * rng(0.81, 1.19)), [a[i], b[i], b[k], a[k]])
      }
      w.face(shade(stone, 1.23), [rings[3][i], [x, y + 0.045, z], rings[3][k]])
    }
  }
  for (let i = 0; i < 5; i++) {
    ledge(-0.74 + rng(-0.18, 0.24), 1.18 + i * 0.61, -8.96 - 0.13 * i, 1.47 - i * 0.13, 1.33 - i * 0.095, 1.14)
    ledge(-4.52, 1.25 + i * 0.55, -8.8 - 0.22 * i, 1.81, 1.48, 0.8)
    ledge(4.62, 1.21 + i * 0.63, -8.1 - 0.39 * i, 1.61, 1.56, 0.84)
  }
  ledge(-3.2, 0.35, -5.7, 1.27, 1.2, 0.96)
  ledge(3.88, 0.18, -4.24, 2.1, 1.47, 1.1)
  ledge(4.04, 0.46, -4.72, 1.93, 1.6, 0.62)
  w.collider([3.96, -0.44, -4.53], [3.5, 1.84, 2.77])
  w.collider([-3.2, -0.48, -5.7], [2.23, 1.66, 2.06])
  // Low steps approximate the sloping lake bed for the upright walker.
  for (let i = -16; i <= 16; i++)
    for (let j = -12; j <= 19; j++) {
      const x = i * 0.5,
        z = j * 0.5,
        y = elevation(x, z)
      w.collider([x, y - 1, z], [0.5, 2, 0.5])
    }
  for (const s of [-1, 1]) w.collider([s * 8.2, 1, 1.7], [0.35, 5, 17])
  for (const z of [-6.15, 9.6]) w.collider([0, 1, z], [17, 5, 0.35])
}
