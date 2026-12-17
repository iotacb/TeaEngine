import { Vector2, Vector3, Vector4 } from 'three'
import { isWebGPU, type DrawDevice } from './device'
import { DayClock, daylight, duration, ease, wrapHour } from './clock'
import { isWeather, WeatherSystem, type Weather } from './weather'
import { disposeLight, SkyAtlas } from './sky-atlas'
import type { Content } from './load'
import type { Shelter } from './shelter'
import { clamp } from './math'
import type { WorldSettings } from './types'

const triplet = <T>(fn: () => T) => [fn(), fn(), fn()]
const diffuseSky = [0.48, 0.65, 0.82],
  diffuseFog = [0.16, 0.19, 0.25],
  diffuseHorizon = [1.54, 1.66, 1.91]
const flashTint = [0.76, 0.86, 1.18]

/** Owns lighting residency, independent clock/weather requests and the
 * linear radiance mixture. Never starts asynchronous work during a draw. */
export class Environment {
  readonly clock: DayClock
  readonly weather = new WeatherSystem()
  readonly uniforms = {
    uSun: new Vector3(),
    uEnergy: new Vector3(),
    uSky: new Vector3(),
    uHorizon: new Vector3(),
    uFog: new Vector3(),
    uClimate: new Vector4(),
    uBolt: new Vector4(),
    uMapScale: new Vector2(1, 1),
    uProbeScale: new Vector3(1, 1, 1),
    uMapCell: triplet(() => new Vector2()),
    uProbeCell: triplet(() => new Vector3()),
    uWeight: triplet(() => new Vector3()),
  }
  private atlas?: SkyAtlas
  private pending?: Promise<void>
  private coverJob?: Promise<void>
  private cover?: Shelter
  get shelter() {
    return this.cover
  }
  private async prepareCover() {
    const load = this.content.loadShelter
    if (!load || this.cover) return
    if (this.coverJob) return this.coverJob
    this.coverJob = load().then(map => {
      if (this.disposed) map.texture.dispose()
      else this.cover = map
    })
    try {
      await this.coverJob
    } finally {
      this.coverJob = undefined
    }
  }
  private skyRequest = 0
  private weatherRequest = 0
  private generation = 0
  private disposed = false
  private desiredWeather: Weather = 'clear'
  private readonly config: WorldSettings
  private readonly max2D: number
  private readonly max3D: number
  /** Revise caches only when a control changes, not on every draw. */
  revision = 0
  constructor(
    private readonly content: Content,
    gpu: DrawDevice,
  ) {
    this.config = content.world.config
    this.clock = new DayClock(this.config, content.lighting.id)
    this.max2D = gpu.capabilities.maxTextureSize
    if (isWebGPU(gpu)) this.max3D = gpu.device.limits.maxTextureDimension3D
    else {
      const gl = gpu.getContext() as WebGL2RenderingContext
      this.max3D = gl.getParameter(gl.MAX_3D_TEXTURE_SIZE)
    }
    this.update()
  }
  get lighting() {
    return this.atlas ?? this.content.lighting
  }
  get prepared() {
    return !!this.atlas
  }
  private check() {
    if (this.disposed) throw Error('The renderer was disposed')
  }
  /** Load on first use, share concurrent requests, and retain the original
   * sky until both complete textures exist. */
  async prepare() {
    this.check()
    if (this.atlas || !Object.keys(this.config.skies ?? {}).length) return
    if (this.pending) return this.pending
    const generation = this.generation
    const promise = SkyAtlas.prepare(this.content, this.max2D, this.max3D).then(atlas => {
      if (!atlas) return
      if (this.generation !== generation) {
        atlas.dispose()
        return
      }
      this.atlas = atlas
      this.uniforms.uMapScale.copy(atlas.mapScale)
      this.uniforms.uProbeScale.copy(atlas.volumeScale)
      // Free the original GPU textures. The packed pair replaces them.
      const light = this.content.lighting
      disposeLight(light)
      this.content.lighting = { ...light, lightmap: atlas.lightmap, probes: atlas.probes }
      this.update()
    })
    this.pending = promise
    try {
      await promise
    } finally {
      if (this.pending === promise) this.pending = undefined
    }
  }
  private async schedule(action: () => void) {
    this.check()
    const token = ++this.skyRequest
    try {
      await this.prepare()
    } catch (e) {
      if (token !== this.skyRequest) return false
      throw e
    }
    if (token !== this.skyRequest) return false
    action()
    this.revision++
    this.update()
    return true
  }
  async setSky(id: string, seconds = 0) {
    this.check()
    duration(seconds)
    daylight(this.config, id)
    if (seconds || this.desiredWeather !== 'clear' || this.weather.clouds || this.weather.transitioning)
      return this.schedule(() => this.clock.select(id, seconds))
    // Preserve the cheap single-pair path for static scenes, photo tools
    // and old games. A cut also leaves any running time lapse.
    const token = ++this.skyRequest
    const old = this.content.lighting
    if (!this.atlas && old.id === id && !this.clock.daySeconds && !this.clock.transitioning) {
      this.clock.select(id)
      this.update()
      return true
    }
    let next
    try {
      next = await this.content.loadSky(id)
    } catch (e) {
      if (token !== this.skyRequest) return false
      throw e
    }
    if (token !== this.skyRequest) {
      disposeLight(next)
      return false
    }
    // Weather could have requested the timeline during this read.
    if (this.desiredWeather !== 'clear') {
      disposeLight(next)
      return this.schedule(() => this.clock.select(id))
    }
    this.generation++
    this.pending = undefined
    disposeLight(this.content.lighting)
    this.content.lighting = next
    this.atlas = undefined
    this.uniforms.uMapScale.set(1, 1)
    this.uniforms.uProbeScale.set(1, 1, 1)
    for (const v of [...this.uniforms.uMapCell, ...this.uniforms.uProbeCell]) v.multiplyScalar(0)
    this.clock.select(id)
    this.revision++
    this.update()
    return true
  }
  setTime(hour: number, seconds = 0) {
    wrapHour(hour)
    duration(seconds)
    return this.schedule(() => this.clock.seek(hour, seconds))
  }
  async setDayCycle(seconds: number) {
    duration(seconds)
    if (seconds) return this.schedule(() => this.clock.run(seconds))
    this.check()
    this.skyRequest++
    this.clock.run(0)
    this.revision++
    this.update()
    return true
  }
  async setWeather(name: Weather, seconds = 3.5) {
    this.check()
    duration(seconds)
    if (!isWeather(name)) throw Error('Unknown weather ' + name)
    const token = ++this.weatherRequest
    this.desiredWeather = name
    if (name !== 'clear') {
      try {
        await Promise.all([
          this.config.overcast ? this.prepare() : undefined,
          name === 'rain' || name === 'thunderstorm' ? this.prepareCover() : undefined,
        ])
      } catch (e) {
        if (token !== this.weatherRequest) return false
        this.desiredWeather = this.weather.preset
        throw e
      }
    }
    if (token !== this.weatherRequest) return false
    this.weather.set(name, seconds)
    this.revision++
    this.update()
    return true
  }
  private locate(i: number, id: string) {
    if (!this.atlas) return
    const cell = this.atlas.cells.get(id)!
    this.uniforms.uMapCell[i].copy(cell.uv)
    this.uniforms.uProbeCell[i].copy(cell.xyz)
  }
  advance(dt: number) {
    const moved = this.clock.advance(dt)
    this.weather.advance(dt)
    const { weather: w, uniforms: u } = this
    if (
      moved ||
      w.clouds !== u.uClimate.x ||
      w.rain !== u.uClimate.y ||
      w.flash !== u.uBolt.w ||
      w.storm !== u.uClimate.z
    )
      this.update()
    u.uClimate.w = w.wetness
    return moved
  }
  private update() {
    const { clock: c, weather: w, uniforms: u, config } = this
    const light = this.content.lighting
    light.id = c.sky
    light.settings = daylight(config, c.sky)
    const { clouds, rain, storm, wetness, flash, strike } = w
    u.uClimate.set(clouds, rain, storm, wetness)
    u.uBolt.set(Math.cos(strike.azimuth), Math.sin(strike.azimuth), strike.seed, flash)
    u.uSun.fromArray(c.direction)
    const diffuse = config.overcast ? daylight(config, config.overcast) : undefined
    const over = ease(clamp(clouds / 0.98)),
      extinction = 1 - 0.705 * rain - 0.069 * storm
    const direct = (1 - over * 0.946) * (1 - 0.83 * rain)
    const { from: a, to: b, blend: t } = c
    const solar = clamp(
      (a.light.sun.sky[1] * a.ambient[1] * (1 - t) + b.light.sun.sky[1] * b.ambient[1] * t) / 1.1,
      0.022,
      1,
    )
    this.locate(0, a.sky)
    this.locate(1, b.sky)
    if (config.overcast) this.locate(2, config.overcast)
    for (let i = 0; i < 3; i++) {
      let weight = flash * flashTint[i] * 1.17
      // An overcast sky removes the colored solar bounce from the
      // diffuse bake. Keep local lamp transport lit after sundown.
      for (let j = 0; j < 2; j++) {
        const key = j === 0 ? a : b,
          f = j === 0 ? 1 - t : t
        const local = key.light.lamps?.length ? 0.9 : key.night * 0.7
        const daylight = 1 - local
        const input = f * key.ambient[i]
        let kept = input
        if (diffuse) {
          kept *= 1 - daylight * over * 0.973
          const amount = clamp(key.light.sun.sky[1] / 1.01, 0.018, 1.04)
          weight += input * daylight * amount * over * extinction
        } else kept *= 1 + daylight * (flash * 1.72 - over * (1 - extinction * 0.77))
        u.uWeight[j].setComponent(i, kept)
      }
      u.uWeight[2].setComponent(i, diffuse ? weight : 0)
      u.uEnergy.setComponent(i, c.energy[i] * direct + flash * flashTint[i] * 3.8)
      const sky = solar * extinction
      const stormLight = flash * flashTint[i]
      u.uSky.setComponent(
        i,
        c.skyColor[i] * (1 - over) + (diffuse?.skyColor ?? diffuseSky)[i] * sky * over + stormLight * 1.2,
      )
      u.uHorizon.setComponent(
        i,
        c.horizon[i] * (1 - over) + (diffuse?.horizon ?? diffuseHorizon)[i] * sky * over + stormLight * 1.8,
      )
      u.uFog.setComponent(
        i,
        c.fog[i] * (1 - over) + (diffuse?.fog ?? diffuseFog)[i] * sky * over + stormLight * 0.194,
      )
    }
  }
  dispose() {
    this.disposed = true
    this.cover?.texture.dispose()
    this.generation++
    this.weatherRequest++
    this.skyRequest++
    this.pending = undefined
    // TeaRenderer owns the current pair via content.lighting.
    this.atlas = undefined
  }
}
