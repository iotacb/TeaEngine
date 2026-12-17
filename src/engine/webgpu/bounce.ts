import type { PerspectiveCamera, RenderTarget, Vector2 } from 'three'
import type { TextureStore } from './textures'
import source from './bounce.wgsl?raw'

/** One compute dispatch before hybrid composition. Poses are already in
 * the depth/normal images, so moving props participate without a rebake. */
export class DiffuseBounce {
  private readonly view = new Float32Array(24)
  private readonly params: GPUBuffer
  private readonly pipeline: GPUComputePipeline
  private group?: GPUBindGroup
  private input = -1
  private output = -1

  constructor(
    private device: GPUDevice,
    private images: TextureStore,
  ) {
    this.params = device.createBuffer({
      label: 'Tea diffuse view',
      size: this.view.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
    this.pipeline = device.createComputePipeline({
      label: 'Tea diffuse bounce',
      layout: 'auto',
      compute: {
        module: device.createShaderModule({ label: 'Tea diffuse bounce', code: source }),
        entryPoint: 'indirect',
      },
    })
  }
  run(
    encoder: GPUCommandEncoder,
    frame: RenderTarget,
    target: RenderTarget,
    camera: PerspectiveCamera,
    jitter: Vector2,
    phase: number,
    taps: number,
  ) {
    const { colors, depth } = this.images.target(frame)
    const result = this.images.target(target).colors[0]
    if (!this.group || this.input !== colors[0].id || this.output !== result.id) {
      this.input = colors[0].id
      this.output = result.id
      this.group = this.device.createBindGroup({
        label: 'Tea diffuse inputs',
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.params } },
          { binding: 1, resource: colors[0].view },
          { binding: 2, resource: depth!.view },
          { binding: 3, resource: colors[1].view },
          { binding: 4, resource: colors[2].view },
          { binding: 5, resource: result.view },
        ],
      })
    }
    const p = camera.projectionMatrix.elements
    camera.matrixWorld.toArray(this.view)
    this.view.set([1 / p[0], 1 / p[5], camera.near, camera.far, jitter.x, jitter.y, phase, taps], 16)
    this.device.queue.writeBuffer(this.params, 0, this.view)
    const pass = encoder.beginComputePass({ label: 'Tea diffuse transport' })
    pass.setPipeline(this.pipeline)
    pass.setBindGroup(0, this.group)
    pass.dispatchWorkgroups(Math.ceil(target.width / 8), Math.ceil(target.height / 8))
    pass.end()
  }
  dispose() {
    this.params.destroy()
  }
}
