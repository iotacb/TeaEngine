import { clamp, random, TAU } from './math'
import { duration, ease } from './clock'

/** Cloud optical depth, rain rate, storm strength and mean crosswind (m/s). */
const presets = {
  clear: [0, 0, 0, 0.42],
  cloudy: [0.72, 0, 0, 1.04],
  rain: [0.91, 0.63, 0, 1.88],
  thunderstorm: [1, 1, 1, 3.8],
} as const
export type Weather = keyof typeof presets
export const isWeather = (name: unknown): name is Weather =>
  typeof name === 'string' && Object.hasOwn(presets, name)

export interface Strike {
  /** Radians measured from world +X towards +Z. */
  azimuth: number
  distance: number
  intensity: number
  seed: number
}

/** A deterministic, simulation-time weather model. Precipitation, suspended
 * water and retained moisture have distinct response times. No wall timers. */
export class WeatherSystem {
  private readonly rng: ReturnType<typeof random>
  private readonly start = new Float64Array(4)
  private readonly current = new Float64Array(presets.clear)
  private target: Weather = 'clear'
  private seconds = 0
  private elapsed = 0
  private clock = 0
  private untilStrike = 1.1
  private strikeAge = Infinity
  private thunderAt = Infinity
  private moisture = 0
  private _flash = 0
  private _strike: Strike = { azimuth: 0, distance: 0, intensity: 0, seed: 0 }
  /** Disable flashes without muting the rest of the storm. */
  lightning = true
  wind = presets.clear[3] as number
  /** Integrated displacement lets gusts change speed without teleporting rain. */
  drift = 0
  onLightning?: (strike: Readonly<Strike>) => void
  onThunder?: (strike: Readonly<Strike>) => void
  constructor(seed = 7019) {
    this.rng = random(seed)
  }
  get preset() {
    return this.target
  }
  get transitioning() {
    return this.seconds > 0
  }
  get clouds() {
    return this.current[0]
  }
  get rain() {
    return this.current[1]
  }
  get storm() {
    return this.current[2]
  }
  get wetness() {
    return this.moisture
  }
  get flash() {
    return this.lightning ? this._flash : 0
  }
  get strike() {
    return this._strike as Readonly<Strike>
  }
  /** Pass 0 for an established weather state, including wet ground. */
  set(name: Weather, seconds = 3.5) {
    if (!isWeather(name)) throw RangeError('Unknown weather ' + name)
    duration(seconds)
    if (seconds && this.target === name) return
    this.start.set(this.current)
    this.elapsed = 0
    this.seconds = seconds
    this.target = name
    if (!seconds) {
      this.current.set(presets[name])
      this.moisture = Math.min(1, this.rain * 1.41)
      this.wind = this.current[3]
      if (!this.storm) {
        this.strikeAge = this.thunderAt = Infinity
        this._flash = 0
        this.untilStrike = 1.1
      }
    }
  }
  advance(dt: number) {
    duration(dt)
    if (!dt) return
    this.clock += dt
    if (this.seconds) {
      this.elapsed += dt
      const t = ease(clamp(this.elapsed / this.seconds))
      const target = presets[this.target]
      for (let i = 0; i < 4; i++) this.current[i] = this.start[i] * (1 - t) + target[i] * t
      if (this.elapsed + 1e-9 >= this.seconds) {
        this.current.set(target)
        this.seconds = 0
      }
    }
    const rain = this.rain
    const desired = rain > 0 ? Math.min(1, rain * 1.41) : 0
    const rate = desired > this.moisture ? 0.28 + rain * 0.28 : 0.065 + 0.066 * (1 - this.clouds)
    this.moisture += (desired - this.moisture) * (1 - Math.exp(-dt * rate))
    if (this.moisture < 0.0005 && !rain) this.moisture = 0
    const gust =
      0.22 * Math.sin(this.clock * 1.25 + 0.46 * Math.sin(this.clock * 0.41)) + 0.09 * Math.sin(this.clock * 2.86)
    this.wind = this.current[3] * (1 + gust)
    this.drift += dt * this.wind
    this.strikeAge += dt
    if (this.strikeAge >= this.thunderAt && this.thunderAt !== Infinity) {
      this.thunderAt = Infinity
      this.onThunder?.(this._strike)
    }
    if (this.storm > 0.58 && this.target === 'thunderstorm') {
      this.untilStrike -= dt
      if (this.untilStrike <= 0) {
        this.untilStrike = this.rng(7.5, 17.2)
        this.strikeAge = 0
        const distance = this.rng(360, 1440)
        this.thunderAt = distance / 343
        this._strike = {
          distance,
          azimuth: this.rng(0, TAU),
          intensity: this.rng(0.74, 1.07) * this.storm,
          seed: this.rng(1, 847),
        }
        if (this.lightning) this.onLightning?.(this._strike)
      }
    } else if (this.storm < 0.03) this.untilStrike = 1.1
    // A single short leader, then an extended cloud glow. Never strobe.
    const age = this.strikeAge
    this._flash =
      age < 1.6
        ? this._strike.intensity *
          ease(clamp(age / 0.084)) *
          (0.77 * Math.exp(-Math.max(0, age - 0.094) * 8.4) + 0.23 * Math.exp(-age * 2.76))
        : 0
  }
}
