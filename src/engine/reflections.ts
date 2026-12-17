import {
  WebGLCubeRenderTarget,
  LinearMipmapLinearFilter,
  PerspectiveCamera,
  Vector3,
  type TextureDataType,
  type IUniform,
} from 'three'
import type { DrawDevice } from './device'
import type { ReflectionVolume } from './types'

const axes = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
] as const

/** Room-local specular captures. Exclude actors and transparent glass to
 * avoid baking moving objects into their own reflections. The GPU builds
 * the roughness mip chain only after all six faces have been rendered. */
export class Reflections {
  private readonly camera = new PerspectiveCamera(90, 1, 0.05, 95)
  private readonly captures: WebGLCubeRenderTarget[]
  private readonly positions: Vector3[]
  private dirty = true
  private nextRoom = 0
  constructor(volumes: ReflectionVolume[], type: TextureDataType, compact: boolean) {
    this.positions = volumes.map(v => new Vector3(...v.position))
    this.captures = volumes.map(
      () =>
        new WebGLCubeRenderTarget(compact ? 64 : 128, {
          type,
          generateMipmaps: true,
          minFilter: LinearMipmapLinearFilter,
        }),
    )
  }
  bind(volumes: ReflectionVolume[], uniforms: Record<string, IUniform>) {
    const lo: Vector3[] = [],
      hi: Vector3[] = [],
      centers: Vector3[] = []
    for (let i = 0; i < 3; i++) {
      const box = volumes[i]?.bounds
      lo.push(box ? new Vector3().fromArray(box) : new Vector3())
      hi.push(box ? new Vector3().fromArray(box, 3) : new Vector3())
      centers.push(this.positions[i] ?? new Vector3())
      uniforms['tRoom' + i] = { value: this.captures[i]?.texture ?? null }
    }
    uniforms.uRoomCount = { value: volumes.length }
    uniforms.uRoomLo = { value: lo }
    uniforms.uRoomHi = { value: hi }
    uniforms.uRoomCenter = { value: centers }
    uniforms.uRoomMips = { value: Math.log2(this.captures[0]?.width ?? 1) }
  }
  invalidate() {
    this.dirty = true
  }
  update(gpu: DrawDevice, render: (camera: PerspectiveCamera) => void, step = false) {
    if (!this.dirty && !step) return
    const single = step && !this.dirty
    this.dirty = false
    const room = single ? this.nextRoom++ % Math.max(1, this.captures.length) : -1
    const cam = this.camera,
      at = new Vector3()
    for (let i = 0; i < this.captures.length; i++) {
      if (single && i !== room) continue
      const cube = this.captures[i]
      cam.position.copy(this.positions[i])
      for (let face = 0; face < 6; face++) {
        const [x, y, z] = axes[face]
        cam.up.set(0, y === 0 ? -1 : 0, y)
        cam.lookAt(at.set(x, y, z).add(cam.position))
        cam.updateMatrixWorld()
        cube.texture.mipmapsAutoUpdate = face === 5
        gpu.setRenderTarget(cube, face)
        gpu.clear()
        render(cam)
      }
    }
  }
  dispose() {
    for (const cube of this.captures) cube.dispose()
  }
}
