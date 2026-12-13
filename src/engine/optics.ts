import type { PerspectiveCamera, Vector4 } from 'three'

/** Thin lens controls. Set fStop to zero for a deep-focus walking camera.
 * Focal length and film gate use millimetres. Distances use scene metres. */
export class Optics {
  fStop = 0
  focalLength = 35
  sensor = 36
  focusDistance = 0
  locked = false

  /** Match depth of field to an existing perspective projection. The film
   * gate spans the longer side, including on portrait phones. */
  matchCamera(camera: Pick<PerspectiveCamera, 'projectionMatrix'>) {
    const m = camera.projectionMatrix.elements
    this.focalLength = 0.5 * this.sensor * Math.min(m[0], m[5])
  }

  /** Signed disc radius, in full-resolution pixels. Positive is beyond
   * the focal plane. Reciprocal metres interpolate linearly in the depth buffer. */
  parameters(target: Vector4, longEdge: number) {
    const { fStop, focalLength, sensor, focusDistance, locked } = this
    if (fStop === 0) return target.set(0, 0, 0, 0)
    if (
      ![fStop, focalLength, sensor, focusDistance].every(Number.isFinite) ||
      fStop < 0 ||
      focalLength <= 0 ||
      sensor <= 0 ||
      focusDistance < 0
    )
      throw Error('Invalid lens settings')
    const metres = focalLength * 0.001
    const scale = (0.5 * longEdge * metres * focalLength) / (sensor * fStop)
    return target.set(
      scale,
      metres,
      focusDistance > 0 ? 1 / Math.max(focusDistance, metres + 0.01) : 0,
      Number(locked),
    )
  }
}
