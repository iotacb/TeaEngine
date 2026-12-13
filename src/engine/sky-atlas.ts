import { Data3DTexture, DataTexture, LinearFilter, Vector2, Vector3 } from 'three'
import type { Content, Lighting } from './load'
import type { V3 } from './types'

/** Tile a set of equally sized images or volumes without exceeding the
 * device limit. Favor whole contiguous slices over interleaving rows. */
export function tiles([w, h, d]: V3, count: number, limit: number, volume: boolean): V3 {
  const mx = Math.floor(limit / w),
    my = Math.floor(limit / h),
    mz = volume ? Math.floor(limit / d) : 1
  let best: V3 | undefined,
    used = Infinity
  for (let x = 1; x <= Math.min(count, mx); x++) {
    for (let y = 1; y <= Math.min(Math.ceil(count / x), my); y++) {
      const z = Math.ceil(count / (x * y)),
        size = x * y * z
      if (z <= mz && size < used) {
        best = [x, y, z]
        used = size
      }
    }
  }
  if (!best) throw Error('Light atlas exceeds the device texture limit')
  return best
}
function pack(layers: Lighting[], limit: number, volume: boolean) {
  const first = layers[0]
  const { width: w, height: h } = volume ? first.probes.image : first.lightmap.image
  const d = volume ? first.probes.image.depth : 1
  const [nx, ny, nz] = tiles([w, h, d], layers.length, limit, volume)
  const data = new Uint8Array(4 * w * h * d * nx * ny * nz)
  const offsets: V3[] = []
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i]
    const input = volume ? layer.probes.image.data : layer.lightmap.image.data
    if (!input || input.length !== w * h * d * 4) throw Error('Incompatible sky dimensions')
    const cx = i % nx,
      cy = Math.floor(i / nx) % ny,
      cz = Math.floor(i / (nx * ny))
    offsets.push([cx / nx, cy / ny, cz / nz])
    if (nx === 1 && ny === 1) {
      data.set(input, i * input.length)
      continue
    }
    const row = w * 4
    for (let z = 0; z < d; z++) {
      const out = ((cz * d + z) * h * ny * nx + cy * h * nx + cx) * row
      if (nx === 1) data.set(input.subarray(z * row * h, (z + 1) * row * h), out)
      else
        for (let y = 0; y < h; y++) {
          const start = (z * h + y) * row
          data.set(input.subarray(start, start + row), out + nx * y * row)
        }
    }
  }
  return { data, width: w * nx, height: h * ny, depth: d * nz, scale: [1 / nx, 1 / ny, 1 / nz] as V3, offsets }
}
export function disposeLight(light: Lighting) {
  light.probes.dispose()
  light.lightmap.dispose()
}

/** One 2D and one 3D sampler for the entire timeline. A key change only
 * moves two UV offsets. Decode the stored square-root radiance in the
 * shader before blending to avoid dimming at the midpoint. */
export class SkyAtlas {
  readonly lightmap: DataTexture
  readonly probes: Data3DTexture
  readonly mapScale: Vector2
  readonly volumeScale: Vector3
  readonly cells = new Map<string, { uv: Vector2; xyz: Vector3 }>()
  constructor(layers: Lighting[], max2D: number, max3D: number) {
    const map = pack(layers, max2D, false),
      volume = pack(layers, max3D, true)
    this.lightmap = new DataTexture(map.data, map.width, map.height)
    this.probes = new Data3DTexture(volume.data, volume.width, volume.height, volume.depth)
    for (const t of [this.lightmap, this.probes]) {
      t.minFilter = t.magFilter = LinearFilter
      t.needsUpdate = true
    }
    this.mapScale = new Vector2().fromArray(map.scale)
    this.volumeScale = new Vector3(...volume.scale)
    for (let i = 0; i < layers.length; i++) {
      this.cells.set(layers[i].id, {
        uv: new Vector2().fromArray(map.offsets[i]),
        xyz: new Vector3(...volume.offsets[i]),
      })
    }
  }
  static async prepare(content: Content, max2D: number, max3D: number) {
    const original = content.lighting
    const names = ['default', ...Object.keys(content.world.config.skies ?? {})]
    if (names.length === 1) return
    const loaded: Lighting[] = [original]
    try {
      // Decode in small batches on phones. A failure leaves the live pair
      // and the controller unmodified. No network work in the draw loop.
      const pending = names.filter(name => name !== original.id)
      for (let i = 0; i < pending.length; i += 2) {
        const result = await Promise.allSettled(pending.slice(i, i + 2).map(id => content.loadSky(id)))
        for (const entry of result) if (entry.status === 'fulfilled') loaded.push(entry.value)
        for (const entry of result) if (entry.status === 'rejected') throw entry.reason
      }
      return new SkyAtlas(loaded, max2D, max3D)
    } finally {
      for (const value of loaded) if (value !== original) disposeLight(value)
    }
  }
  dispose() {
    this.lightmap.dispose()
    this.probes.dispose()
  }
}
