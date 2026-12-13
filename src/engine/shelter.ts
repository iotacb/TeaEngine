import { DataTexture, RGFormat, Vector2, Vector4 } from 'three'
import { expand } from './compression'
import type { WorldData } from './types'

/** Shared weather occlusion for the simulation, rain, glass and wet ground. */
export class Shelter {
  readonly texture: DataTexture
  readonly bounds = new Vector4(0, 0, 1, 1)
  readonly range = new Vector2(-1e4, 0)
  private constructor(
    private readonly data: Uint8Array<ArrayBuffer>,
    readonly width: number,
    readonly height: number,
  ) {
    this.texture = new DataTexture(data, width, height, RGFormat)
    this.texture.needsUpdate = true
  }
  static async decode(response: Response, world: WorldData) {
    const meta = world.shelter
    if (!meta) throw Error('This world has no rain cover')
    const { width, height, floor, span, key } = meta
    if (!(
      width > 0 &&
      height > 0 &&
      width <= 1280 &&
      height <= 1280 &&
      Number.isInteger(width) &&
      Number.isInteger(height) &&
      span > 0
    ))
      throw Error('Invalid rain cover size')
    const bytes = await expand(response, width * height * 2 + 8)
    if (new DataView(bytes.buffer).getBigUint64(0).toString(16).padStart(16, '0') !== key)
      throw Error('Stale rain cover. Cook the scene again.')
    const cover = new Shelter(bytes.subarray(8), width, height)
    const { spacing, origin, size } = world.config.grid
    cover.bounds.set(
      origin[0] - spacing * 0.5,
      origin[2] - spacing * 0.5,
      1 / (spacing * size[0]),
      1 / (spacing * size[2]),
    )
    cover.range.set(floor, span)
    return cover
  }
  heightAt(x: number, z: number) {
    const b = this.bounds
    const i = Math.floor((x - b.x) * b.z * this.width),
      j = Math.floor((z - b.y) * b.w * this.height)
    if (i < 0 || j < 0 || i >= this.width || j >= this.height) return -Infinity
    const index = 2 * (j * this.width + i)
    const code = this.data[index] + this.data[index + 1] * 256
    return code ? this.range.x + (this.range.y * code) / 65535 : -Infinity
  }
  openAt(x: number, y: number, z: number) {
    return this.heightAt(x, z) <= y + 0.075
  }
  /** A small listening area softens the transition across thresholds. */
  exposure(x: number, y: number, z: number) {
    let count = 0
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++) if (this.openAt(x + a * 0.54, y, z + b * 0.54)) count++
    return count / 9
  }
}
