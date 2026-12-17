import type { Texture, Vector3, Vector4 } from 'three'
import type { WaterSurface } from '../water-surface'
import type { TextureStore } from './textures'
import source from './caustics.wgsl?raw'

const side = 768
const capacity = side * side
const slots = 2
type Pool = {
  grid: number
  weather: number
  revision: number
  data: Float32Array<ArrayBuffer>
  uniforms: GPUBuffer
  trace: GPUBindGroup
  resolve: GPUBindGroup
}

/** Caustics at the depth of up to two visible basins. The camera does
 * not affect the result. A repeated still sample reuses the same field.
 * Each basin gets its own parameter buffer. Scratch atomics are shared
 * between consecutive dispatches, including during world transitions. */
export class ProjectedCaustics {
  readonly density: GPUBuffer
  private readonly energy: GPUBuffer
  private readonly trace: GPUComputePipeline
  private readonly resolve: GPUComputePipeline
  private readonly pools: Pool[] = []
  private readonly values = new Float32Array(20 + 12 * 4)

  constructor(
    private readonly device: GPUDevice,
    private readonly images: TextureStore,
  ) {
    this.density = device.createBuffer({
      label: 'Tea pool light',
      size: capacity * slots * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    })
    this.energy = device.createBuffer({
      label: 'Tea ray energy',
      size: capacity * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    })
    const module = device.createShaderModule({ label: 'Tea pool caustics', code: source })
    this.trace = device.createComputePipeline({
      label: 'Tea water refraction',
      layout: 'auto',
      compute: { module, entryPoint: 'project' },
    })
    this.resolve = device.createComputePipeline({
      label: 'Tea water flux',
      layout: 'auto',
      compute: { module, entryPoint: 'resolve' },
    })
  }
  private bindings(slot: number, grid: Texture, weather: Texture) {
    const map = this.images.get(grid)
    const wind = this.images.get(weather)
    const old = this.pools[slot]
    if (old && old.grid === map.id && old.weather === wind.id) return old
    const uniforms =
      old?.uniforms ??
      this.device.createBuffer({
        label: 'Tea basin',
        size: this.values.byteLength,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.UNIFORM,
      })
    const shared = [
      { binding: 0, resource: { buffer: uniforms } },
      { binding: 4, resource: { buffer: this.energy } },
    ]
    const trace = this.device.createBindGroup({
      layout: this.trace.getBindGroupLayout(0),
      entries: [
        ...shared,
        { binding: 1, resource: map.view },
        { binding: 2, resource: wind.view },
        { binding: 3, resource: wind.sampler },
      ],
    })
    const resolve = this.device.createBindGroup({
      layout: this.resolve.getBindGroupLayout(0),
      entries: [...shared, { binding: 5, resource: { buffer: this.density } }],
    })
    return (this.pools[slot] = {
      grid: map.id,
      weather: wind.id,
      revision: -1,
      data: new Float32Array(this.values.length),
      uniforms,
      trace,
      resolve,
    })
  }

  run(
    encoder: GPUCommandEncoder,
    slot: number,
    body: WaterSurface,
    grid: Texture,
    weather: Texture,
    sun: Vector3,
    resolution: number,
    settings: Vector4,
  ) {
    const pool = this.bindings(slot, grid, weather)
    const { width, length, depth } = body
    const scale = Math.min(side / Math.max(width, length), resolution * Math.min(1.65, Math.sqrt(1.8 / depth)))
    const w = Math.min(side, Math.max(32, Math.ceil(scale * width)))
    const h = Math.min(side, Math.max(32, Math.ceil(scale * length)))
    const rate = resolution >= 38 ? 2 : 1
    settings.set(w, h, slot * capacity, body.projectedCaustics)
    const values = this.values
    values.set([
      body.minX,
      body.minZ,
      width,
      length,
      body.dx,
      body.dz,
      depth,
      body.time,
      sun.x,
      sun.y,
      sun.z,
      body.waves.length / 4,
      body.swell,
      body.capillary,
      slot * capacity,
      rate,
      w,
      h,
      1 / w,
      1 / h,
    ])
    values.set(body.waves, 20)
    if (pool.revision === body.revision && values.every((v, i) => v === pool.data[i])) return
    pool.revision = body.revision
    pool.data.set(values)
    this.device.queue.writeBuffer(pool.uniforms, 0, values)
    encoder.clearBuffer(this.energy, 0, w * h * 4)
    const pass = encoder.beginComputePass({ label: 'Tea projected caustics' })
    pass.setPipeline(this.trace)
    pass.setBindGroup(0, pool.trace)
    pass.dispatchWorkgroups(Math.ceil((w * rate) / 8), Math.ceil((h * rate) / 8))
    pass.setPipeline(this.resolve)
    pass.setBindGroup(0, pool.resolve)
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8))
    pass.end()
  }
  dispose() {
    this.energy.destroy()
    this.density.destroy()
    for (const pool of this.pools) pool.uniforms.destroy()
    this.pools.length = 0
  }
}
