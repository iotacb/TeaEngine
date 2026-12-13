import type { SoundStage } from './sound'
import { clamp } from './math'
import type { Strike, WeatherSystem } from './weather'

/** Procedural rain and thunder. Share the game's SoundStage so fades, reverb,
 * silence and offline renders behave just like the rest of the scene. */
export class WeatherSound {
  private patterAt = 0
  private fine?: [AudioParam, AudioParam]
  private roof?: AudioParam
  private gust?: AudioParam
  private exposure = 1
  constructor(private readonly bus: SoundStage) {}

  /** Feed the fraction of open sky around the listener. A low, centered
   * roof roll replaces the brighter stereo patter as we move indoors. */
  update(weather: WeatherSystem, exposure: number) {
    const { rain, storm, wind } = weather
    const a = this.bus,
      t = a.now
    this.exposure = clamp(exposure)
    if (!this.fine) {
      if (rain <= 0.001) return
      this.fine = [a.wind(3420, 0.68, 0.921, -0.81), a.wind(4050, 0.76, 1.077, 0.81)]
      this.roof = a.wind(549, 0.86, 0.682, -0.04)
      this.gust = a.wind(248, 0.92, 0.72, 0.24)
    }
    const open = this.exposure
    const close = rain * (0.046 + 0.65 * open)
    const pulse = 0.9 + 0.07 * Math.sin(2.97 * t) + 0.06 * Math.sin(1.71 * t)
    this.fine[0].setTargetAtTime(close * 0.068 * pulse, t, 0.19)
    this.fine[1].setTargetAtTime(close * 0.059 * (1.9 - pulse), t, 0.19)
    this.roof!.setTargetAtTime(rain * (0.106 - 0.067 * open) * pulse, t, 0.33)
    this.gust!.setTargetAtTime((storm * 0.126 + rain * 0.064) * (0.74 + 0.26 * open) * wind * 0.31, t, 0.32)
    if (t < this.patterAt || rain < 0.08) return
    this.patterAt = t + (0.038 + 0.146 * Math.random()) / Math.sqrt(rain)
    const pan = Math.random() * 1.8 - 0.9
    for (let i = 0; i < 2; i++) {
      const hz = 470 + Math.random() * 800 + open * (1200 + 2500 * Math.random())
      a.rustle(
        {
          frequency: hz,
          end: hz * 0.48,
          attack: 0.001,
          length: 0.064 + 0.09 * Math.random(),
          delay: 0.056 * i,
          pan: i ? -0.65 * pan : pan,
          level: rain * (0.014 + 0.037 * Math.random()) * (0.63 + 0.37 * open),
          send: 0.32,
        },
        1.42,
      )
    }
  }

  /** Call from WeatherSystem.onThunder. Propagation delay is already
   * accounted for. The echoes spread out and soften with distance. */
  thunder(strike: Readonly<Strike>, yaw: number) {
    const a = this.bus
    const pan = Math.cos(strike.azimuth + yaw) * 0.82
    const near = clamp(1 - strike.distance / 1610)
    const gain = strike.intensity * (0.63 + 0.37 * this.exposure) * (0.75 + 0.68 * near)
    const snap = near * this.exposure
    a.rustle(
      {
        frequency: 370 + 830 * snap,
        end: 103,
        attack: 0.012,
        length: 0.64,
        level: gain * (0.149 + snap * 0.33),
        pan,
        send: 1.04,
      },
      0.84,
    )
    a.rustle(
      {
        frequency: 236 + near * 126,
        end: 89,
        attack: 0.036,
        length: 1.55,
        delay: 0.118,
        level: gain * 0.42,
        pan: pan * 0.67,
        send: 1.13,
      },
      0.91,
    )
    // Initial pressure wave, followed by separate diffuse rolls.
    for (let i = 0; i < 6; i++) {
      const t = i * 0.346 + (i ? Math.random() * 0.225 : 0)
      const spread = i === 0 ? pan : pan * 0.44 + Math.sin(strike.seed + i * 3.86) * 0.39
      a.rustle(
        {
          frequency: 104 + near * 56 + Math.random() * 59,
          end: 43 + 39 * Math.random(),
          length: 2.33 + 1.6 * Math.random(),
          attack: i ? 0.098 + 0.13 * Math.random() : 0.027,
          delay: t,
          level: (gain * 1.21) / (1 + i * 0.36),
          pan: spread,
          send: 1.2,
        },
        0.72,
        'lowpass',
      )
    }
  }
}
