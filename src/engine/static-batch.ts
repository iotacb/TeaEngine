import { Mesh, type BufferGeometry, type Material } from 'three'

/** One shared index buffer per world, one range list per surface kind.
 * This is the BatchedMesh submission interface of the pinned WebGL
 * backend. It dispatches WEBGL_multi_draw where available and indexed
 * draws otherwise. Tea vertices are already in world space, so the raw
 * material has no instance matrix, ID or color texture to upload. */
export class StaticBatch extends Mesh {
  readonly isBatchedMesh = true
  readonly _colorsTexture = null
  readonly _multiDrawStarts: Int32Array
  readonly _multiDrawCounts: Int32Array
  _multiDrawCount = 0

  constructor(geometry: BufferGeometry, material: Material, kind: number, capacity: number) {
    super(geometry, material)
    this.matrixAutoUpdate = this.frustumCulled = false
    this.renderOrder = kind
    this._multiDrawStarts = new Int32Array(capacity)
    this._multiDrawCounts = new Int32Array(capacity)
    this.begin(material)
  }

  begin(material: Material) {
    this.material = material
    this.visible = false
    this._multiDrawCount = 0
  }

  append(start: number, length: number) {
    if (!length) return
    const n = this._multiDrawCount,
      offsets = this._multiDrawStarts,
      counts = this._multiDrawCounts
    // GL accepts byte offsets, and counts in elements. Tea indices are
    // uint32 even for the smallest scenes.
    if (n && offsets[n - 1] + counts[n - 1] * 4 === start * 4) {
      counts[n - 1] += length
    } else {
      this.visible = true
      offsets[n] = start * 4
      counts[n] = length
      this._multiDrawCount++
    }
  }
}
