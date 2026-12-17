import sharp from 'sharp'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { clamp, random } from '../src/engine/math'
import { material, type Material } from '../src/engine/world'
import type { V3, V2, TextureLibrary } from '../src/engine/types'

export const N = 1024,
  L = N * N
export const blend = (a: number, b: number, t: number) => a + (b - a) * t
const curve = (t: number) => t * t * (3 - 2 * t)
export const sat = (x: number) => clamp(Math.round(x), 0, 255)
export function fields(rng: ReturnType<typeof random>) {
  function field(dim: number) {
    const values = Float32Array.from({ length: dim * dim }, () => rng(-1, 1))
    const out = new Float32Array(L)
    for (let i = 0; i < L; i++) {
      const u = ((i % N) * dim) / N,
        v = (Math.floor(i / N) * dim) / N
      const a = Math.floor(u),
        b = Math.floor(v),
        c = (a + 1) % dim,
        d = (b + 1) % dim
      out[i] = blend(
        blend(values[a + dim * b], values[c + dim * b], curve(u - a)),
        blend(values[a + dim * d], values[c + dim * d], curve(u - a)),
        curve(v - b),
      )
    }
    return out
  }
  const [a, b, c, d, e, f, g, h] = [4, 8, 16, 32, 64, 128, 256, 512].map(field)
  const wide = (i: number) =>
    0.57 * a[i] + 0.31 * b[i] + 0.16 * c[i] + 0.1 * d[i] + 0.07 * e[i] + 0.05 * f[i] + 0.04 * g[i] + 0.025 * h[i]
  const fine = (i: number) => 0.24 * d[i] + 0.26 * e[i] + 0.21 * f[i] + 0.18 * g[i] + 0.13 * h[i]
  return { c, d, e, f, g, h, wide, fine }
}
export function weatherPixels(rng: ReturnType<typeof random>, noiseFields: ReturnType<typeof fields>) {
  const { c, d, e, f, g, h, wide, fine } = noiseFields
  const noise = Buffer.alloc(4 * L)
  for (let i = 0; i < L; i++) {
    const t = wide(i)
    noise[4 * i] = sat(128 + 163 * t)
    noise[4 * i + 1] = sat(
      128 + 135 * (0.65 * c[i] + 0.38 * d[i] + 0.21 * e[i] + 0.118 * f[i] + 0.063 * g[i] + 0.05 * h[i]),
    )
    noise[4 * i + 2] = sat(128 + 180 * fine(i) + rng(-18, 18))
    noise[4 * i + 3] = 255
  }
  return noise
}
export function relief(height: Float32Array, amount: number) {
  const out = Buffer.alloc(4 * L)
  for (let i = 0; i < L; i++) {
    const x = i % N
    const dx = (height[i + (x === 0 ? N - 1 : -1)] - height[i + (x === N - 1 ? 1 - N : 1)]) * amount
    const dy = (height[(i + L - N) % L] - height[(i + N) % L]) * amount
    const l = 127 / Math.sqrt(1 + dx * dx + dy * dy)
    out[4 * i] = sat(128 + l * dx)
    out[4 * i + 1] = sat(128 + l * dy)
    out[4 * i + 2] = sat(height[i] * 255)
    out[4 * i + 3] = 255
  }
  return out
}
export async function encode(file: string, buf: Buffer, size: number, q: number, dir = 'public/textures') {
  mkdirSync(dir, { recursive: true })
  const target = join(dir, file + '.webp')
  await sharp(buf, { raw: { width: N, height: N, channels: 4 } })
    .resize(size, size)
    .webp({ quality: q, alphaQuality: 100, smartSubsample: true, effort: 5 })
    .toFile(target)
}

/** Both device libraries use the same material slot. */
export async function writeSurface(
  name: string,
  pixels: Buffer,
  normal?: Buffer,
  quality = 87,
  dir = 'public/textures',
) {
  await Promise.all([
    encode(name, pixels, N, quality, dir),
    encode(name + '-sm', pixels, N / 2, 85, dir),
    normal && encode(name + '-n', normal, N, 87, dir),
    normal && encode(name + '-n-sm', normal, N / 2, 83, dir),
  ])
}
type ImageFile = string | Buffer
type Channel = 'red' | 'green' | 'blue'
const channelIndex = { red: 0, green: 1, blue: 2 }

// Keep masks opaque and lossless. Chroma subsampling would otherwise
// smear a metal boundary into neighbouring wetness and occlusion values.
async function writeMasks(name: string, data: Buffer, dir: string) {
  mkdirSync(dir, { recursive: true })
  const image = sharp(data, { raw: { width: N, height: N, channels: 4 } })
  await Promise.all(
    [N, N / 2].map(size =>
      image
        .clone()
        .resize(size, size)
        .webp({ lossless: true, effort: 4 })
        .toFile(join(dir, name + '-mask' + (size === N ? '' : '-sm') + '.webp')),
    ),
  )
}
async function pixels(source: ImageFile) {
  return sharp(source).resize(N, N, { fit: 'fill' }).toColourspace('srgb').ensureAlpha().raw().toBuffer()
}
function flat(color: number) {
  const buf = Buffer.alloc(4 * L)
  buf.fill(Buffer.from([(color >>> 16) & 255, (color >>> 8) & 255, color & 255, 255]))
  return buf
}
function average(rgba: Buffer): V3 {
  const sum: V3 = [0, 0, 0]
  const linear = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2)
  let alpha = 0
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3] / 255
    sum[0] += linear[rgba[i]] * a
    sum[1] += linear[rgba[i + 1]] * a
    sum[2] += linear[rgba[i + 2]] * a
    alpha += a
  }
  return sum.map(x => x / Math.max(1, alpha)) as V3
}
export type SurfaceOptions = {
  /** Height image, or true to derive approximate height from albedo. */
  height?: ImageFile | true
  /** Optional tangent space normal map. Red and green carry XY. */
  normal?: ImageFile
  /** Independent, linear roughness, not a luminance estimate from color.
   * For packed occlusion / roughness / metallic maps select 'green'. */
  roughness?: ImageFile
  roughnessChannel?: Channel
  /** glTF-style packed occlusion (R), roughness (G) and metalness (B).
   * Individual maps below take precedence over their packed channels. */
  orm?: ImageFile
  metalness?: ImageFile
  metalnessChannel?: Channel
  occlusion?: ImageFile
  occlusionChannel?: Channel
  /** White accepts water, black leaves the material dry. */
  wetMask?: ImageFile
  wetMaskChannel?: Channel
  /** Source normals point up (OpenGL) by default. */
  normalY?: 'up' | 'down'
  strength?: number
  size?: number | V2
  tint?: number
  quality?: number
  properties?: Partial<Omit<Material, 'layer' | 'tint' | 'scale'>>
}

/** Offline material compiler for projects without a custom texture pipeline.
 * Inputs are a color integer, encoded image bytes, or local file paths. */
export class Materials {
  private readonly names: string[] = []
  private readonly normals: number[] = []
  private readonly masks: number[] = []
  private mask?: string
  constructor(readonly folder = 'public/textures') {}
  get library(): TextureLibrary {
    return {
      files: [...this.names],
      relief: [...this.normals],
      weather: this.mask,
      ...(this.masks.length ? { masks: [...this.masks] } : {}),
    }
  }
  private validate(name: string) {
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name) || /-(sm|n|mask)$/i.test(name))
      throw Error('Use a simple surface name without reserved -n, -mask or -sm suffixes')
    if (this.names.includes(name) || this.mask === name) throw Error('Duplicate texture ' + name)
  }
  async weather(seed = 0xd21a4d, name = 'weather') {
    this.validate(name)
    this.mask = name
    const rng = random(seed)
    await encode(name, weatherPixels(rng, fields(rng)), 512, 94, this.folder)
  }
  async add(name: string, source: ImageFile | number = 0xffffff, options: SurfaceOptions = {}) {
    this.validate(name)
    const layer = this.names.length
    if (layer >= 256) throw Error('Maximum of 256 albedo layers')
    const hasRelief = !!(options.height || options.normal || options.roughness || options.orm)
    const hasMasks = !!(options.orm || options.metalness || options.occlusion || options.wetMask)
    if (this.normals.length + this.masks.length + Number(hasRelief) + Number(hasMasks) > 256)
      throw Error('Maximum of 256 relief and mask layers combined')
    if (hasRelief) {
      if (this.normals.length >= 128) throw Error('Maximum of 128 relief layers')
      this.normals.push(layer)
    }
    if (hasMasks) this.masks.push(layer)
    this.names.push(name)
    const rgba = typeof source === 'number' ? flat(source) : await pixels(source)
    let detail: Buffer | undefined
    const orm = options.orm ? await pixels(options.orm) : undefined
    if (hasRelief) {
      const elevation = options.height === true ? rgba : options.height ? await pixels(options.height) : undefined
      const heights = new Float32Array(L)
      for (let i = 0, j = 0; i < L; i++, j += 4)
        heights[i] = elevation
          ? (elevation[j] * 0.2126 + elevation[j + 1] * 0.7152 + elevation[j + 2] * 0.0722) / 255
          : 0.5
      detail = relief(heights, options.strength ?? 2)
      if (options.normal) {
        const xy = await pixels(options.normal)
        for (let i = 0; i < xy.length; i += 4) {
          detail[i] = xy[i]
          detail[i + 1] = options.normalY === 'down' ? 255 - xy[i + 1] : xy[i + 1]
        }
      }
      if (options.roughness || orm) {
        const channel = options.roughness ? channelIndex[options.roughnessChannel ?? 'red'] : 1
        const microsurface = options.roughness ? await pixels(options.roughness) : orm!
        // Keep alpha >= 1/2 so canvas premultiplication retains the normal.
        // Leave opaque alpha for the unambiguous scalar-material fallback.
        for (let i = 0; i < microsurface.length; i += 4)
          detail[i + 3] = 128 + Math.round((microsurface[i + channel] * 120) / 255)
      }
    }
    let masks: Buffer | undefined
    if (hasMasks) {
      masks = flat(0xffffff)
      const inputs: [ImageFile | undefined, Channel | undefined][] = [
        [options.occlusion, options.occlusionChannel],
        [options.wetMask, options.wetMaskChannel],
        [options.metalness, options.metalnessChannel],
      ]
      for (const [target, [source, channel]] of inputs.entries()) {
        const values = source ? await pixels(source) : target !== 1 ? orm : undefined
        if (!values) continue
        const src = source ? channelIndex[channel ?? 'red'] : target
        for (let i = 0; i < values.length; i += 4) masks[i + target] = values[i + src]
      }
    }
    await Promise.all([
      writeSurface(name, rgba, detail, options.quality ?? 90, this.folder),
      masks && writeMasks(name, masks, this.folder),
    ])
    return material(layer, options.tint, options.size, {
      albedo: average(rgba),
      metal: options.metalness || options.orm ? 1 : 0,
      ...options.properties,
    })
  }
}

/** Load linear displacement independently of the albedo and normal. Use it
 * with reliefPatch to cast a real silhouette in the bake and shadow maps. */
export async function heightSampler(source: ImageFile, amplitude: number, origin = 0.5) {
  if (!Number.isFinite(amplitude) || !Number.isFinite(origin)) throw Error('Invalid displacement range')
  const data = await pixels(source)
  return (u: number, v: number) => {
    const fx = (u - Math.floor(u)) * N - 0.5,
      fy = (v - Math.floor(v)) * N - 0.5
    const x = Math.floor(fx),
      y = Math.floor(fy)
    const h = (a: number, b: number) => data[4 * (((a + N) % N) + N * ((b + N) % N))] / 255
    return (
      amplitude *
      (blend(blend(h(x, y), h(x + 1, y), fx - x), blend(h(x, y + 1), h(x + 1, y + 1), fx - x), fy - y) - origin)
    )
  }
}
