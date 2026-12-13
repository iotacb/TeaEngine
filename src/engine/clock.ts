import { clamp, norm, TAU } from './math'
import type { DayKey, Daylight, V3, WorldSettings } from './types'

const white: V3 = [1, 1, 1]
const horizon: V3 = [2.13, 1.91, 1.77]

export function wrapHour(hour: number) {
  if (!Number.isFinite(hour)) throw RangeError('Time must be a finite number of hours')
  const h = hour % 24
  if (h === 0) return 0
  return h < 0 ? (h + 24) % 24 : h
}
export function duration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) throw RangeError('Expected a non-negative duration in seconds')
  return seconds
}
export function ease(t: number) {
  return t * t * (3 - 2 * t)
}
export function daylight(config: WorldSettings, name: string): Daylight {
  if (name === 'default') return config
  if (!Object.hasOwn(config.skies ?? {}, name)) throw Error('Unknown sky ' + name)
  return config.skies![name]
}
export function validateClock(config: WorldSettings) {
  const keys = config.dayCycle
  if (config.overcast !== undefined) daylight(config, config.overcast)
  if (keys && keys.length < 2) throw Error('A day cycle needs at least two keys')
  let last = -1
  for (const key of keys ?? []) {
    daylight(config, key.sky)
    if (!(key.hour >= 0 && key.hour < 24 && key.hour > last)) throw Error('Day hours must increase in [0, 24)')
    last = key.hour
    if (key.direction && !(Math.hypot(...key.direction) > 0 && Number.isFinite(Math.hypot(...key.direction))))
      throw Error('Invalid day key direction')
    for (const v of [key.ambient, key.direct]) {
      if (v && v.some(x => !Number.isFinite(x) || x < 0)) throw Error('Invalid day key energy')
    }
  }
  for (const { night } of [config, ...Object.values(config.skies ?? {}), ...(keys ?? [])]) {
    if (night !== undefined && !(night >= 0 && night <= 1)) throw Error('Night weight must be in [0, 1]')
  }
}

// Use the nearest unwrapped angle so the sun can cross due west.
function turn(angle: number) {
  return angle > Math.PI ? angle - TAU : angle < -Math.PI ? angle + TAU : angle
}
function arc(start: number, end: number, slopeIn: number, slopeOut: number, f: number, span: number) {
  // Cubic Hermite, with tangent units converted from radians/hour.
  return start + (end - start) * ease(f) + span * f * (1 - f) * ((1 - f) * slopeIn - f * slopeOut)
}
function orbit(keys: readonly SolarKey[]) {
  const points = keys.map(({ direction: [x, y, z] }) => ({
    azimuth: Math.atan2(z, x),
    altitude: Math.asin(clamp(y, -1, 1)),
    azRate: 0,
    altRate: 0,
  }))
  for (let i = 0; i < points.length; i++) {
    const prev = (i + points.length - 1) % points.length,
      next = (i + 1) % points.length
    const a = points[prev],
      b = points[i],
      c = points[next]
    const before = wrapHour(keys[i].hour - keys[prev].hour)
    const after = wrapHour(keys[next].hour - keys[i].hour)
    // Shape-preserving tangent for unevenly spaced keys. Only stop
    // motion when the path actually reverses, such as solar noon.
    function slope(incoming: number, outgoing: number) {
      const u = incoming / before,
        v = outgoing / after
      if (u * v <= 0) return 0
      return (3 * (before + after)) / ((before + 2 * after) / u + (2 * before + after) / v)
    }
    b.azRate = slope(turn(b.azimuth - a.azimuth), turn(c.azimuth - b.azimuth))
    b.altRate = slope(b.altitude - a.altitude, c.altitude - b.altitude)
  }
  return points
}

// A one-bake game gets a useful starter cycle. Named bakes without explicit
// times are equally spaced, beginning with the default at midday.
export function dayTrack(config: WorldSettings): DayKey[] {
  validateClock(config)
  if (config.dayCycle) return config.dayCycle
  const skies = ['default', ...Object.keys(config.skies ?? {}).filter(id => id !== config.overcast)]
  if (skies.length > 1)
    return skies
      .map((sky, i) => ({ sky, hour: wrapHour(12 + (24 * i) / skies.length) }))
      .sort((a, b) => a.hour - b.hour)
  const moon: DayKey = {
    hour: 0,
    sky: 'default',
    direction: [-0.4, 0.64, 0.65],
    direct: [0.011, 0.023, 0.078],
    ambient: [0.028, 0.051, 0.118],
    night: 1,
  }
  return [
    moon,
    { ...moon, hour: 4.75, direction: [-0.9, 0.2, -0.25] },
    {
      hour: 6.5,
      sky: 'default',
      direction: [0.89, 0.2, 0.4],
      direct: [0.86, 0.46, 0.32],
      ambient: [0.74, 0.56, 0.52],
    },
    { hour: 12, sky: 'default' },
    {
      hour: 17.5,
      sky: 'default',
      direction: [-0.87, 0.27, -0.32],
      direct: [1, 0.62, 0.34],
      ambient: [0.88, 0.59, 0.49],
    },
    { ...moon, hour: 20.25, direction: [0.6, 0.24, 0.63] },
  ]
}

export interface SolarKey {
  readonly sky: string
  readonly hour: number
  readonly light: Daylight
  readonly direction: V3
  readonly direct: V3
  readonly ambient: V3
  readonly night: number
}

/** Simulation clock in decimal local hours. The last interval straddles
 * midnight. Seeking from a moving clock begins at its current position. */
export class DayClock {
  readonly keys: readonly SolarKey[]
  readonly direction: V3 = [0, 1, 0]
  readonly energy: V3 = [0, 0, 0]
  readonly skyColor: V3 = [0, 0, 0]
  readonly horizon: V3 = [0, 0, 0]
  readonly fog: V3 = [0, 0, 0]
  readonly center: V3 = [0, 0, 0]
  width = 0
  height = 0
  lamps = 0
  night = 0
  /** Key pair and eased fraction used for diffuse transport. */
  from: SolarKey
  to: SolarKey
  blend = 0
  private readonly path: ReturnType<typeof orbit>
  private period = 0
  private value = 0
  private elapsed = 0
  private span = 0
  private start = 0
  private delta = 0
  private target = 0
  private settled: string
  private fixed?: SolarKey
  constructor(
    private readonly config: WorldSettings,
    id = 'default',
  ) {
    this.keys = dayTrack(config).map(key => this.key(key))
    this.path = orbit(this.keys)
    this.from = this.to = this.keys[0]
    this.settled = id
    this.select(id)
  }
  private key(k: DayKey): SolarKey {
    const light = daylight(this.config, k.sky)
    return {
      sky: k.sky,
      hour: k.hour,
      light,
      direction: norm(k.direction ?? light.sun.direction),
      direct: k.direct ?? white,
      ambient: k.ambient ?? white,
      night: k.night ?? light.night ?? 0,
    }
  }
  get hour() {
    return this.value
  }
  get sky() {
    return this.settled
  }
  get transitioning() {
    return this.span > 0
  }
  get daySeconds() {
    return this.period
  }
  get destination() {
    return this.span ? this.target : this.value
  }
  hourFor(id: string) {
    // When the same bake is used more than once, prefer its unmodified key.
    const raw = this.config.dayCycle?.find(
      k => k.sky === id && !k.direction && !k.ambient && !k.direct && k.night === undefined,
    )
    if (raw) return raw.hour
    if (!this.config.dayCycle && id === 'default') return 12
    return this.keys.find(k => k.sky === id)?.hour
  }
  /** A static sky may also exist outside the timeline, e.g. a diffuse-only bake. */
  select(id: string, seconds = 0) {
    const h = this.hourFor(id)
    if (h === undefined) {
      if (duration(seconds)) throw Error('Timed skies must have day keys')
      this.fixed = this.key({ hour: this.value, sky: id })
      this.period = this.span = 0
      this.sample()
    } else this.seek(h, seconds)
  }
  /** Tween along the shortest arc. An exact tie goes forward. */
  seek(hour: number, seconds = 0) {
    const target = wrapHour(hour)
    duration(seconds)
    this.period = 0
    this.start = this.value
    this.elapsed = 0
    this.target = target
    this.delta = wrapHour(target - this.start)
    if (this.delta > 12) this.delta -= 24
    this.span = Math.abs(this.delta) > 1e-8 && !this.fixed ? seconds : 0
    this.fixed = undefined
    if (!this.span) this.value = target
    this.sample()
  }
  /** Zero freezes the displayed time. One revolution takes this many real seconds. */
  run(seconds: number) {
    this.period = duration(seconds)
    this.span = 0
    if (this.period) this.fixed = undefined
    this.sample()
  }
  advance(dt: number) {
    duration(dt)
    if (!this.span && !this.period) return false
    if (!dt) return false
    if (this.span) {
      this.elapsed += dt
      if (this.elapsed + 1e-9 >= this.span) {
        this.span = 0
        this.value = this.target
      } else this.value = wrapHour(this.start + this.delta * ease(this.elapsed / this.span))
    } else this.value = wrapHour(this.value + (dt / this.period) * 24)
    this.sample()
    return true
  }
  private sample() {
    const keys = this.keys,
      hour = this.value
    let i = keys.length - 1
    while (i >= 0 && hour < keys[i].hour) i--
    if (i < 0) i = keys.length - 1
    const a = (this.from = this.fixed ?? keys[i]),
      b = (this.to = this.fixed ?? keys[(i + 1) % keys.length])
    const span = wrapHour(b.hour - a.hour) || 24
    const fraction = this.fixed ? 0 : clamp(wrapHour(hour - a.hour) / span)
    const t = (this.blend = ease(fraction))
    if (!this.span) this.settled = (t < 0.5 ? a : b).sky
    const l = a.light,
      r = b.light
    this.night = a.night * (1 - t) + b.night * t
    this.lamps = ((l.lamps?.length ? 1 : 0) * (1 - t) + (r.lamps?.length ? 1 : 0) * t) * 6
    this.width = l.shadow.width * (1 - t) + r.shadow.width * t
    this.height = l.shadow.height * (1 - t) + r.shadow.height * t
    for (let j = 0; j < 3; j++) {
      this.center[j] = l.shadow.target[j] * (1 - t) + r.shadow.target[j] * t
      this.energy[j] =
        ((1 - t) * Math.sqrt(l.sun.energy[j] * a.direct[j]) + t * Math.sqrt(r.sun.energy[j] * b.direct[j])) ** 2
      this.skyColor[j] = l.skyColor[j] * a.ambient[j] * (1 - t) + r.skyColor[j] * b.ambient[j] * t
      this.horizon[j] =
        (l.horizon ?? horizon)[j] * a.ambient[j] * (1 - t) + (r.horizon ?? horizon)[j] * b.ambient[j] * t
      this.fog[j] = l.fog[j] * a.ambient[j] * (1 - t) + r.fog[j] * b.ambient[j] * t
    }
    // Interpolate on the sky dome. A linear interpolation of two opposite
    // vectors passes through a zero length sun and an undefined shadow view.
    if (!fraction) {
      for (let j = 0; j < 3; j++) this.direction[j] = a.direction[j]
      return
    }
    const u = this.path[i],
      v = this.path[(i + 1) % keys.length]
    const az = arc(u.azimuth, u.azimuth + turn(v.azimuth - u.azimuth), u.azRate, v.azRate, fraction, span)
    const elev = arc(u.altitude, v.altitude, u.altRate, v.altRate, fraction, span)
    this.direction[0] = Math.cos(az) * Math.cos(elev)
    this.direction[1] = Math.sin(elev)
    this.direction[2] = Math.sin(az) * Math.cos(elev)
  }
}
