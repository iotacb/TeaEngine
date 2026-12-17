/** Offline surfaces for the two pools. Use the existing CC0 Poly Haven
 * scans from Foundry so this cook needs no network or asset service. */
import sharp from 'sharp'
import { clamp, random } from '@tea-engine/core/author'
import { Materials } from '@tea-engine/core/compiler'
import { L, N, blend, fields, relief, sat } from '../../tools/materials'

const rng = random(0xd1a5)
const noise = fields(rng)
const kit = new Materials()
const scan = (name: string) =>
  sharp('public/textures/press-' + name + '.webp')
    .ensureAlpha()
    .raw()
    .toBuffer()
const [base, detail] = await Promise.all([scan('cement'), scan('cement-n')])
const image = (data: Buffer, channels: 1 | 3 | 4) =>
  sharp(data, { raw: { width: N, height: N, channels } })
    .png()
    .toBuffer()
const curve = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

async function ceramic() {
  const color = Buffer.alloc(L * 3),
    orm = Buffer.alloc(L * 3),
    wet = Buffer.alloc(L)
  const elevation = new Float32Array(L)
  const batch = Array.from({ length: 64 }, () => ({
    tone: rng(-8, 8),
    firing: rng(-7, 7),
    depth: rng(-0.057, 0.057),
    tilt: rng(-0.019, 0.019),
    chip: rng() < 0.13,
  }))
  for (let i = 0; i < L; i++) {
    const x = i % N,
      y = Math.floor(i / N),
      u = (x % 128) + 0.5,
      v = (y % 128) + 0.5
    const tile = batch[(x >> 7) + 8 * (y >> 7)]
    const p = Math.min(u, 128 - u),
      q = Math.min(v, 128 - v)
    const corner = Math.hypot(Math.max(0, 4 - p), Math.max(0, 4 - q))
    const abrasion = tile.chip ? 1 - curve(0.4, 2.1, Math.hypot(u, v * 0.7) - 6 + noise.fine(i) * 4) : 0
    const edge = Math.min(p, q, 4 - corner) + noise.h[i] * 0.32 - abrasion * 9
    const joint = 1 - curve(0.66, 1.66, edge)
    const glaze = curve(0.65, 3.8, edge)
    const sample = base[4 * i + 1] - 110
    const speckle = noise.fine(i)
    const scratch = curve(0.32, 0.68, noise.fine((i + 19832) % L)) * curve(0.1, 0.45, noise.wide(i))
    const light = blend(
      209 + tile.tone + 0.39 * sample + 3.1 * speckle - 13 * scratch,
      116 + sample * 0.77 + 27 * speckle,
      joint,
    )
    color[3 * i] = sat(light + 2)
    color[3 * i + 1] = sat(light)
    color[3 * i + 2] = sat(light - 3 + tile.firing * 0.35)
    // The scan's elevation, normal and roughness channels are independent
    // of the photographed albedo. A rolled lip rises above porous grout.
    elevation[i] = clamp(
      0.17 +
        glaze * (0.56 + tile.depth + (tile.tilt * (u - v)) / 128) +
        (detail[4 * i + 2] / 255 - 0.48) * 0.24 +
        0.022 * noise.fine(i) +
        0.016 * noise.c[i] -
        0.16 * abrasion,
    )
    orm[3 * i] = sat(251 - 64 * joint - 29 * abrasion + 5 * speckle)
    orm[3 * i + 1] = sat(
      blend(
        61 + tile.firing + 0.26 * (detail[4 * i + 3] - 190) + 12 * noise.wide(i) + 17 * speckle + 45 * scratch,
        192,
        joint,
      ),
    )
    orm[3 * i + 2] = 0
    wet[i] = sat(247 + 19 * speckle - 137 * joint - 60 * abrasion - 19 * scratch)
  }
  const normals = relief(elevation, 1.09)
  for (let i = 0; i < normals.length; i += 4) {
    normals[i] = sat(normals[i] + (detail[i] - 128) * 0.19)
    normals[i + 1] = sat(normals[i + 1] + (detail[i + 1] - 128) * 0.19)
    normals[i + 3] = 255
  }
  const [albedo, normal, height, packed, wetMask] = await Promise.all([
    image(color, 3),
    image(normals, 4),
    image(Buffer.from(elevation.map(x => 255 * x)), 1),
    image(orm, 3),
    image(wet, 1),
  ])
  await kit.add('lido-tile', albedo, { normal, height, orm: packed, wetMask, quality: 95 })
}

async function brushed() {
  const color = Buffer.alloc(L),
    orm = Buffer.alloc(L * 3),
    height = Buffer.alloc(L)
  const streaks = Float32Array.from({ length: N }, () => rng(-1, 1))
  for (let i = 0; i < L; i++) {
    const x = i % N,
      y = Math.floor(i / N)
    const grain = streaks[y] * (0.69 + 0.31 * noise.wide(i)) + noise.fine(i) * 0.45
    const scuff = curve(0.34, 0.67, noise.fine(i)) * curve(0.14, 0.37, noise.wide(i))
    const hand = 0.5 + 0.5 * noise.wide((i + 37512) % L)
    const line = curve(0.87, 0.98, streaks[(y + Math.floor(x / 192)) % N]) * curve(0.2, 0.52, noise.d[i])
    color[i] = sat(241 + grain * 5 - 7 * scuff - 17 * line)
    orm[3 * i] = 255
    orm[3 * i + 1] = sat(30 + 19 * grain + 23 * hand + 51 * scuff + 42 * line)
    orm[3 * i + 2] = sat(255 - 62 * scuff - 11 * line)
    height[i] = sat(131 + grain * 13 - 24 * line + rng(-2, 2))
  }
  await kit.add('lido-brush', await image(color, 1), {
    height: await image(height, 1),
    orm: await image(orm, 3),
    strength: 0.73,
    quality: 94,
  })
}

async function limewash() {
  const color = Buffer.alloc(L * 3),
    height = Buffer.alloc(L)
  for (let i = 0; i < L; i++) {
    const t = 199 + 0.53 * (base[4 * i + 1] - 110) + 6 * noise.wide(i) + 3 * noise.fine(i)
    color[3 * i] = sat(t + 5)
    color[3 * i + 1] = sat(t + 2)
    color[3 * i + 2] = sat(t - 6)
    height[i] = sat(128 + (detail[4 * i + 2] - 128) * 0.69 + 5 * noise.fine(i))
  }
  await kit.add('lido-lime', await image(color, 3), { height: await image(height, 1), strength: 1.04, quality: 92 })
}

// One atlas for the distant tree line, the small branches outside the
// windows and the veins on the broad leaves of the potted plants.
async function foliage() {
  const pick = random(542)
  const paths: string[] = []
  const stroke = (x: number, y: number, u: number, v: number, w: number, c: string) =>
    paths.push(`<path d="M${x},${y} L${u},${v}" stroke="${c}" stroke-width="${w}"/>`)
  const leaf = (x: number, y: number, w: number, d: number, a: number, c: string) =>
    paths.push(`<ellipse cx="${x}" cy="${y}" rx="${w}" ry="${d}" fill="${c}" transform="rotate(${a} ${x} ${y})"/>`)
  const palette = ['#4b6030', '#82973e', '#668533', '#adba59', '#36592e', '#86a24c']
  paths.push('<g clip-path="url(#pine)">')
  stroke(256, 1021, 256, 101, 13, '#392c25')
  stroke(256, 310, 256, 21, 5, '#43372e')
  for (let i = 0; i < 61; i++) {
    const t = 1 - i / 61,
      y = 18 + 883 * t + pick(-8, 8)
    for (const dir of [-1, 1]) {
      const length = (9 + 211 * t ** 0.7) * pick(0.41, 1.04) * (i % 5 === 1 ? 0.49 : 1)
      const u = 256 + length * dir,
        v = y + length * pick(-0.21, 0.48)
      const shade = ['#243c32', '#37533d', '#2d4438', '#567249', '#5f8247'][Math.floor(pick(0, 5))]
      stroke(256, y, u, v, 5 + 7 * t, shade)
      for (let j = 0; j < 19; j++) {
        const x = 256 + ((u - 256) * j) / 19,
          h = y + ((v - y) * j) / 19,
          r = pick(4, 28) * (1 + t * 0.41)
        const endX = x + dir * pick(0.44, 1.44) * r
        stroke(x, h, endX, h + r, 4, shade)
        leaf(x, h + r * 0.26, r * 0.8, r * 0.32, dir * 41, shade)
        leaf(endX, h + r, r * 0.57, 3.8, dir * 57, j % 5 === 0 ? '#84a461' : shade)
      }
    }
  }
  paths.push('</g><g clip-path="url(#bough)">')
  const twig = (x: number, y: number, a: number, r: number, n: number) => {
    const u = x + Math.sin(a) * r,
      v = y - Math.cos(a) * r
    stroke(x, y, u, v, Math.max(1, r * 0.057), '#59432c')
    if (n > 0) {
      for (let k = -1; k <= 1; k++)
        twig(u, v, a + k * pick(0.37, 1.08) + pick(-0.21, 0.21), r * pick(0.53, 0.71), n - 1)
    } else {
      const group = Math.floor(pick(0, palette.length))
      for (let i = 0; i < 22; i++) {
        const f = pick(0, Math.PI * 2),
          d = pick(1, 37)
        leaf(
          u + d * Math.sin(f),
          v + d * Math.cos(f),
          pick(5, 13),
          pick(2, 5),
          pick(-99, 90),
          palette[i % 3 ? group : i % palette.length],
        )
      }
    }
  }
  twig(768, 505, -0.14, 154, 4)
  twig(770, 490, 0.44, 113, 3)
  paths.push('</g>')
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">' +
    '<defs><clipPath id="pine"><rect x="3" y="3" width="506" height="1018"/></clipPath>' +
    '<clipPath id="bough"><rect x="515" y="3" width="506" height="506"/></clipPath></defs>' +
    paths.join('') +
    '</svg>'
  const pixels = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer()
  for (let y = N / 2; y < N; y++)
    for (let x = N / 2; x < N; x++) {
      const i = y * N + x,
        u = (x - 768) / 256,
        v = (y - 512) / 512,
        d = Math.abs(u)
      const rib = curve(0.98, 1, Math.cos(117 * (v - 0.24 * d + 0.04 * u * u) + noise.c[i] * 0.32))
      const vein = 1 - curve(0.003, 0.023, d)
      const t = 1.1 + rib * 0.15 + vein * 0.43 + noise.wide(i) * 0.15 + noise.fine(i) * 0.19 - 0.24 * v + 0.1 * u
      pixels[i * 4] = sat(74 * t + vein * 61)
      pixels[i * 4 + 1] = sat(126 * t)
      pixels[i * 4 + 2] = sat(49 * t + 14)
      pixels[i * 4 + 3] = 255
    }
  await kit.add('lido-foliage', await image(pixels, 4), { quality: 94 })
}

// The two printed vinyl skins share a sheet. Each row runs tail to nose,
// from the centre of the back down one flank to the belly. The opposite
// flank uses the same print. Leave a margin for the smaller mip levels.
async function vinyl() {
  const pick = random(8347)
  const spots: string[] = []
  for (let i = 0; i < 53; i++) {
    const x = pick(44, 767),
      y = pick(84, 212)
    const radius = pick(4, 17)
    const color = ['#187331', '#269b35', '#d2f749', '#367e21'][i % 4]
    spots.push(`<ellipse cx="${x}" cy="${y}" rx="${radius}" ry="${radius * pick(0.56, 0.93)}" fill="${color}"/>`)
  }
  const teeth = Array.from({ length: 8 }, (_, i) => {
    const x = 777 + 24 * i,
      y = 204 + 13 * Math.sin(i * 0.4)
    return `<path d="M${x} ${y} q8 ${i % 3 ? 32 : 46} 17 2" fill="#ffffeb"/>`
  })
  const print = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">
    <path fill="#091525" d="M0 0H1024V512H0Z"/>
    <path fill="#fffdf3" d="M0 247 Q130 247 195 225
      C237 211 287 148 368 162 C313 190 265 254 365 286
      C441 311 520 342 635 323 Q718 308 792 254 Q830 241 891 265
      Q936 282 983 249 L1024 249 V512 H0Z"/>
    <path fill="#425568" d="M292 0H457 Q384 34 357 77 Q358 26 292 0"/>
    <path fill="#fffff8" d="M645 133 C663 90 775 113 788 152
      C805 201 681 184 651 155 Q641 146 645 133"/>
    <circle cx="819" cy="210" r="20" fill="#040a16" stroke="#bfdce4" stroke-width="4"/>
    <ellipse cx="817" cy="209" rx="14" ry="15" fill="#477792"/>
    <circle cx="821" cy="207" r="12" fill="#060911"/>
    <circle cx="826" cy="202" r="5" fill="#ffffff"/>
    <circle cx="816" cy="214" r="2" fill="#c6f4ff"/>
    <path d="M776 272 Q782 254 807 255 Q901 291 960 264" fill="none" stroke="#081221" stroke-width="5"/>
    <g transform="translate(0 512)">
      <path fill="#82d60d" d="M0 0H1024V512H0Z"/>
      <path fill="#44b812" d="M0 0H775Q737 126 640 86 T465 87 T250 95 T0 70Z"/>
      <path fill="#ceed39" d="M0 207Q84 282 202 221 T396 234 T596 224 T791 233 T1024 184 V512H0Z"/>
      ${spots.join('')}
      <path fill="#fff497" d="M0 258Q155 293 329 276 T630 271 Q737 270 779 216 Q861 244 955 219 L1024 215 V512H0Z"/>
      <path fill="#173927" d="M751 173 Q813 230 959 194 L1024 189 V223 L958 227 Q798 263 751 173"/>
      <path d="M751 174q-8 -11 -17 0" fill="none" stroke="#173927" stroke-width="7" stroke-linecap="round"/>
      ${teeth.join('')}
      <g fill="#398827"><circle cx="851" cy="161" r="5"/><circle cx="872" cy="152" r="4"/>
        <circle cx="870" cy="175" r="3"/><circle cx="890" cy="169" r="6"/></g>
    </g>
  </svg>`
  // Shallow ripples in the vinyl catch the windows, especially around the
  // welded join. The ink itself has no relief.
  const height = Buffer.alloc(L),
    rough = Buffer.alloc(L)
  for (let i = 0; i < L; i++) {
    const x = i % N,
      y = Math.floor(i / N) % 512
    const join = Math.abs(y - 256)
    const ribs = Math.sin(0.27 * x + noise.d[i] * 2 + 0.11 * join)
    const crinkle = (5 * noise.f[i] + 4 * ribs) * Math.exp(-join / 23)
    height[i] = sat(128 + 16 * noise.wide(i) + crinkle - 19 * Math.exp(-0.32 * join * join))
    rough[i] = sat(52 + 6 * noise.wide(i) + 10 * noise.fine(i) + 22 * Math.exp(-join / 7))
  }
  await kit.add('lido-vinyl', Buffer.from(print), {
    height: await image(height, 1),
    roughness: await image(rough, 1),
    strength: 0.62,
    quality: 97,
  })
}

await ceramic()
await brushed()
await limewash()
await foliage()
await vinyl()
console.log('Compiled glazed tile, brushed alloy, limewash, foliage and vinyl', kit.library)
