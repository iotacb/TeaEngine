import { Matrix4, type PerspectiveCamera } from 'three'

/** One saved projection per pass. Compare against the last *rendered*
 * pose so that many small movements still accumulate. Inputs are in
 * metres and render-target pixels, independent of screen resolution. */
export class ViewCache {
  private view = new Matrix4()
  private projection = new Matrix4()
  private valid = false
  time = 0

  invalidate() {
    this.valid = false
  }

  save(cam: PerspectiveCamera, time: number) {
    this.view.copy(cam.matrixWorld)
    this.projection.copy(cam.projectionMatrix)
    this.valid = true
    this.time = time
  }

  reusable(cam: PerspectiveCamera, focalPixels: number, nearest: number, tolerance: number) {
    if (!this.valid || !this.projection.equals(cam.projectionMatrix)) return false
    const a = this.view.elements,
      b = cam.matrixWorld.elements
    // Rotation chord = Frobenius norm of the difference / sqrt(2).
    // Compare an estimate of retinal motion at the closest receiver.
    let rotation = 0
    for (let j = 0; j < 11; j++) rotation += (a[j] - b[j]) ** 2
    const motion = (a[12] - b[12]) ** 2 + (a[13] - b[13]) ** 2 + (a[14] - b[14]) ** 2
    const shift = Math.sqrt(motion) / Math.max(0.01, nearest) + Math.sqrt(0.5 * rotation)
    return shift * focalPixels <= tolerance
  }
}
