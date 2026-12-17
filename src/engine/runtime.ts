import { loadContent, type AssetReader } from './load'
import { TeaRenderer, profiles, type Quality } from './renderer'
import { Governor } from './governor'
import { clamp } from './math'
import { isWebGPU, requestWebGPUDevice, type Backend, type Output } from './device'
import type { WebGPUDriver } from './webgpu/driver'

export type Tier = Quality | 'auto'
export interface Startup {
  world: string
  /** Auto prefers a hardware WebGPU adapter and falls back to WebGL 2. */
  backend?: Backend | 'auto'
  /** Auto requests extended-range output on HDR displays only. */
  output?: Output | 'auto'
  /** Optional lighting state, loaded in place of the default pair. */
  sky?: string
  /** Allocate the optional second render target used by the lighting inspector. */
  inspectable?: boolean

  quality?: Tier
  small?: boolean
  /** Use the encoded, 8-bit WebGL 2 compatibility path. */
  compat?: boolean
  base?: string
  read?: AssetReader
  progress?: (amount: number) => void
}
export function useSmallLibrary() {
  return (
    matchMedia('(pointer:coarse)').matches ||
    ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4
  )
}

export class TeaRuntime {
  private readonly watch: ResizeObserver
  private readonly governor: Governor
  private frameId = 0
  private last = -1
  private waiting = false
  private running = false
  private suspended = false
  quality: Tier
  time = 0
  fps = 0
  /** Browser animation-frame timestamp in milliseconds, before dt clamping. */
  get timestamp() {
    return this.last
  }
  private cap = 0
  /** Set to zero for display refresh, or limit idle and paused rendering. */
  get limit() {
    return this.cap
  }
  set limit(fps: number) {
    if (fps === this.cap) return
    this.cap = fps
    this.governor.reset()
    this.fps = 0
    this.last = -1
  }
  before?: (time: number, dt: number) => void
  after?: (time: number, dt: number) => void
  onContext?: (lost: boolean) => void
  onError?: (error: unknown) => void
  static async create(canvas: HTMLCanvasElement, options: Startup) {
    if (options.compat && options.backend === 'webgpu') throw Error('Encoded compatibility mode requires WebGL 2')
    const backend = options.compat ? 'webgl2' : (options.backend ?? 'auto')
    const small = options.small ?? useSmallLibrary()
    const quality = options.quality ?? 'auto'
    const content = await loadContent(
      options.world,
      small,
      x => options.progress?.(0.85 * x),
      options.base,
      options.read,
      options.sky,
    )
    options.progress?.(0.88)
    // Canvas context types are exclusive. Negotiate the adapter and
    // device before requesting either type on the application's canvas.
    let driver: WebGPUDriver | undefined
    if (backend !== 'webgl2' && (navigator.gpu || backend === 'webgpu')) {
      try {
        const device = await requestWebGPUDevice(backend === 'auto')
        try {
          const { WebGPUDriver } = await import('./webgpu/driver')
          driver = WebGPUDriver.create(canvas, device, options.output ?? 'auto', backend === 'auto')
        } catch (error) {
          device.destroy()
          throw error
        }
      } catch (error) {
        if (backend === 'webgpu') throw error
        console.warn('TeaEngine is using WebGL 2.', error)
      }
    }
    if (
      !driver &&
      !canvas.getContext('webgl2', {
        alpha: false,
        stencil: false,
        antialias: false,
        powerPreference: 'high-performance',
      })
    )
      throw Error('WebGL 2 is unavailable on this device')
    const renderer = new TeaRenderer(
      canvas,
      content,
      quality === 'auto' ? (small ? 'compact' : 'high') : quality,
      options.compat,
      small,
      options.inspectable,
      driver,
    )
    options.progress?.(0.94)
    return new TeaRuntime(renderer, small, quality)
  }
  constructor(
    readonly renderer: TeaRenderer,
    readonly mobile: boolean,
    quality: Tier,
  ) {
    this.quality = quality
    this.governor = new Governor(mobile)
    const el = renderer.gpu.domElement
    this.watch = new ResizeObserver(() => {
      this.waiting = true
    })
    this.watch.observe(el)
    if (isWebGPU(renderer.gpu)) {
      renderer.gpu.onLoss = () => this.lost()
      renderer.gpu.onRestore = this.restore
      renderer.gpu.onError = this.fail
    }
    el.addEventListener('webglcontextlost', this.lost)
    el.addEventListener('webglcontextrestored', this.restore)
    document.addEventListener('visibilitychange', this.wake)
    document.addEventListener('resume', this.wake)
    window.addEventListener('pageshow', this.wake)
  }
  private lost = (e?: Event) => {
    e?.preventDefault()
    this.suspended = true
    this.onContext?.(true)
  }
  private restore = () => {
    this.suspended = false
    this.wake()
    this.renderer.invalidate()
    this.onContext?.(false)
  }
  private wake = () => {
    this.last = -1
    this.governor.reset()
    this.waiting = true
  }
  choose(tier: Tier) {
    this.quality = tier
    const target = tier === 'auto' ? (this.mobile ? 'compact' : 'high') : tier
    this.governor.reset()
    this.renderer.scale = 1
    this.renderer.setQuality(target)
  }
  private tick = (stamp: number) => {
    if (!this.running) return
    this.frameId = requestAnimationFrame(this.tick)
    if (this.suspended || document.hidden || this.renderer.lost) return
    let dt = this.last < 0 ? 0.016 : (stamp - this.last) * 0.001
    if (this.last >= 0 && this.limit && dt < 1 / this.limit - 0.001 && !this.waiting) return
    this.last = stamp
    const r = this.renderer
    if (!this.limit && this.quality === 'auto') {
      const decision = this.governor.sample(dt, r.scale, r.quality)
      if (decision && decision.quality !== r.quality) {
        // Keep roughly the same number of shaded pixels when changing tier.
        const el = r.gpu.domElement
        const pixels = el.clientWidth * el.clientHeight * devicePixelRatio ** 2
        const budget = Math.min(profiles[decision.quality].pixels, pixels)
        r.scale = clamp(Math.sqrt((el.width * el.height) / Math.max(1, budget)), 0.55, 1)
        r.setQuality(decision.quality)
      } else if (decision) {
        this.waiting = true
        r.scale = decision.scale
      }
    }
    if (this.waiting) {
      this.waiting = false
      r.resize()
    }
    if (dt > 0) {
      const blend = Math.exp(-dt * 3)
      this.fps = this.fps === 0 ? 1 / dt : 1 / (blend / this.fps + (1 - blend) * dt)
    }
    dt = clamp(dt, 0.001, 0.12)
    this.time += dt
    try {
      this.before?.(this.time, dt)
      r.draw(this.time, dt)
      this.after?.(this.time, dt)
    } catch (error) {
      this.fail(error)
    }
  }
  private fail = (error: unknown) => {
    this.stop()
    if (this.onError) this.onError(error)
    else throw error
  }
  start() {
    if (this.running) return
    this.running = true
    this.wake()
    this.frameId = requestAnimationFrame(this.tick)
  }
  stop() {
    this.running = false
    cancelAnimationFrame(this.frameId)
  }
  dispose() {
    this.stop()
    const el = this.renderer.gpu.domElement
    el.removeEventListener('webglcontextlost', this.lost)
    el.removeEventListener('webglcontextrestored', this.restore)
    document.removeEventListener('visibilitychange', this.wake)
    document.removeEventListener('resume', this.wake)
    window.removeEventListener('pageshow', this.wake)
    this.watch.disconnect()
    this.renderer.dispose()
  }
}
