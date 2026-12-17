import { Matrix4, Vector3, Vector4, type Box3 } from 'three'

// Six faces of the axis-aligned receiver bounds. Each bit selects the
// upper coordinate of one axis. A box can straddle the camera or project
// beyond all four screen edges, including when it covers the entire image.
const faces = [
  [0, 1, 3, 2],
  [4, 5, 7, 6],
  [0, 1, 5, 4],
  [2, 3, 7, 6],
  [0, 2, 6, 4],
  [1, 3, 7, 5],
]
const vertices = (capacity: number) => Array.from({ length: capacity }, () => new Vector3())
function side(p: Vector3, plane: number) {
  const a = plane < 2 ? p.x : p.y
  return p.z + (plane & 1 ? a : -a)
}

/** The reflection camera keeps its full projection. A separate crop
 * restricts the culling frustum, and a scissor skips unobservable pixels.
 * Here Vector3 holds homogeneous (x,y,w), before perspective division. */
export class ReflectionWindow {
  readonly crop = new Matrix4()
  readonly scissor = new Vector4()
  private points = vertices(8)
  private a = vertices(12)
  private b = vertices(12)
  private left = 1
  private bottom = 1
  private right = -1
  private top = -1

  reset() {
    this.left = this.bottom = 1
    this.right = this.top = -1
  }
  /** Scale the quality tier's mirror resolution by visible coverage.
   * Separate grow and shrink thresholds keep the same allocation when
   * a walking camera sways back and forth along a boundary. */
  scale(previous: number) {
    if (this.right < this.left || this.top < this.bottom) return 1
    const area = 0.25 * (this.right - this.left) * (this.top - this.bottom)
    if (area < (previous < 0.8 ? 0.08 : 0.045)) return 0.68
    if (area < (previous < 1 ? 0.22 : 0.14)) return 0.86
    if (area > (previous > 1 ? 0.41 : 0.55)) return 1.16
    return 1
  }
  private include(p: Vector3) {
    if (p.z <= 1e-6) {
      this.left = this.bottom = -1
      this.right = this.top = 1
      return
    }
    const x = p.x / p.z,
      y = p.y / p.z
    this.left = Math.min(this.left, x)
    this.bottom = Math.min(this.bottom, y)
    this.right = Math.max(this.right, x)
    this.top = Math.max(this.top, y)
  }
  add(box: Box3, vp: Matrix4) {
    const e = vp.elements
    let any = 0,
      all = 15
    for (let i = 0; i < 8; i++) {
      const x = i & 1 ? box.max.x : box.min.x
      const y = i & 2 ? box.max.y : box.min.y
      const z = i & 4 ? box.max.z : box.min.z
      const v = this.points[i].set(
        e[0] * x + e[4] * y + e[8] * z + e[12],
        e[1] * x + e[5] * y + e[9] * z + e[13],
        e[3] * x + e[7] * y + e[11] * z + e[15],
      )
      const mask =
        Number(v.x > v.z) | (Number(-v.x > v.z) << 1) | (Number(v.y > v.z) << 2) | (Number(-v.y > v.z) << 3)
      any |= mask
      all &= mask
    }
    if (all) return
    if (!any) {
      for (const v of this.points) this.include(v)
      return
    }
    for (const face of faces) {
      let src = this.a,
        dst = this.b,
        n = 4
      for (let j = 0; j < 4; j++) src[j].copy(this.points[face[j]])
      for (let plane = 0; plane < 4 && n; plane++) {
        if (!(any & (1 << plane))) continue
        let count = 0
        let prev = src[n - 1],
          s = side(prev, plane)
        for (let j = 0; j < n; j++) {
          const next = src[j],
            t = side(next, plane)
          if (s < 0 !== t < 0) dst[count++].lerpVectors(prev, next, s / (s - t))
          if (t >= 0) dst[count++].copy(next)
          s = t
          prev = next
        }
        const tmp = src
        src = dst
        dst = tmp
        n = count
      }
      for (let j = 0; j < n; j++) this.include(src[j])
    }
  }
  fit(width: number, height: number) {
    if (this.right < this.left || this.top < this.bottom) {
      this.crop.identity()
      this.scissor.set(0, 0, width, height)
      return false
    }
    // Include the maximum screen distortion from relief and travelling
    // waves, plus two pixels for quantization and bilinear footprints.
    const pad = 0.05
    const l = Math.max(0, Math.floor((this.left * 0.5 + 0.5 - pad) * width) - 2)
    const b = Math.max(0, Math.floor((this.bottom * 0.5 + 0.5 - pad) * height) - 2)
    const r = Math.min(width, Math.ceil((this.right * 0.5 + 0.5 + pad) * width) + 2)
    const t = Math.min(height, Math.ceil((this.top * 0.5 + 0.5 + pad) * height) + 2)
    this.scissor.set(l, b, r - l, t - b)
    this.crop
      .makeScale(width / (r - l), height / (t - b), 1)
      .setPosition((width - r - l) / (r - l), (height - t - b) / (t - b), 0)
    return (t - b) * (r - l) < width * height
  }
}
