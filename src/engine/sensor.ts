import type { Vector4 } from 'three'
import { clamp } from './math'
/** Exposure relative to a calibrated scene. Field of view and focusing
 * stay under camera/optics control. An f-stop on the lens takes priority. */
export class Sensor {
  enabled = false
  iso = 400
  seconds = 1 / 60
  aperture = 4
  bias = 0
  referenceEV = Math.log2(240)
  /** Positive and negative radial distortion, and red/blue separation. */
  distortion = 0.011
  dispersion = 0.44
  /** Weight of the central metering region. */
  center = 0.55
  /** Adaptation in reciprocal seconds towards brighter and darker scenes. */
  close = 3.8
  open = 1.42
  /** Compress the brightest channels before the display curve. */
  shoulder = 0.105
  noise = 0.008
  ev100(aperture = this.aperture) {
    if (![aperture, this.seconds, this.iso].every(v => Number.isFinite(v) && v > 0))
      throw Error('Use positive f-number, shutter time and ISO')
    return Math.log2(((aperture ** 2 / this.seconds) * 100) / this.iso)
  }
  gain(fStop = 0) {
    if (!this.enabled) return 1
    if (
      ![
        this.bias,
        this.referenceEV,
        this.distortion,
        this.dispersion,
        this.center,
        this.shutterNoise,
        this.shoulder,
        this.close,
        this.open,
      ].every(Number.isFinite) ||
      this.open < 0 ||
      this.close < 0
    )
      throw Error('Invalid camera response')
    return 2 ** clamp(this.referenceEV - this.ev100(fStop || this.aperture) + this.bias, -12, 12)
  }
  get shutterNoise() {
    return this.noise * Math.sqrt(this.iso / 400)
  }
  /** @internal Metering, distortion, chromatic separation and noise. */
  parameters(meter: Vector4, lens: Vector4) {
    meter.set(this.enabled ? 1 : 0, clamp(this.center), this.close, this.open)
    if (!this.enabled) lens.set(0.011, 0, 0, 0)
    else
      lens.set(
        clamp(this.distortion, -0.1, 0.1),
        clamp(this.dispersion, -4, 4),
        clamp(this.shutterNoise, 0, 0.2),
        clamp(this.shoulder, 0, 1),
      )
  }
}
