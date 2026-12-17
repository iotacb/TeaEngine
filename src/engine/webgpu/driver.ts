/// <reference types="@webgpu/types" preserve="true" />
import {
  Frustum,
  Matrix4,
  Mesh,
  Points,
  RawShaderMaterial,
  Vector3,
  type BufferGeometry,
  type Camera,
  type Object3D,
  type PerspectiveCamera,
  type RenderTarget,
  type Texture,
  type Vector2,
  type Vector4,
} from 'three'
import { StaticBatch } from '../static-batch'
import { requestWebGPUDevice, type Output } from '../device'
import { DiffuseBounce } from './bounce'
import type { WaterSurface } from '../water-surface'
import { ProjectedCaustics } from './caustics'
import { GeometryStore } from './geometry'
import { maxInstances } from './parameters'
import { Programs, type TargetLayout } from './programs'
import { TextureStore } from './textures'

type Draw = Mesh<BufferGeometry, RawShaderMaterial> | Points<BufferGeometry, RawShaderMaterial>
type Item = { object: Draw; z: number }
function byPass(a: Item, b: Item) {
  const x = a.object,
    y = b.object
  if (x.material.transparent !== y.material.transparent) return x.material.transparent ? 1 : -1
  if (x.renderOrder !== y.renderOrder) return x.renderOrder - y.renderOrder
  if (x.material.transparent) return b.z - a.z || x.id - y.id
  return x.material.id - y.material.id || x.geometry.id - y.geometry.id || x.id - y.id
}

/** Native command encoder for Tea's frame graph. Three.js supplies scene
 * transforms, CPU geometry, cameras and resource lifetime notifications.
 * No GL context or intermediate canvas is involved. */
export class WebGPUDriver {
  readonly isTeaWebGPU = true
  readonly info = {
    render: { calls: 0, triangles: 0 },
    reset: () => {
      this.info.render.calls = this.info.render.triangles = 0
    },
  }
  private readonly range = matchMedia('(dynamic-range: high)')
  private format: GPUTextureFormat = 'bgra8unorm'
  private readonly frustum = new Frustum()
  private readonly vp = new Matrix4()
  private layerMask = 1
  private readonly center = new Vector3()
  private readonly queue: Item[] = []
  private readonly models: Draw[] = []
  private draws = 0
  private target: RenderTarget | null = null
  /** @internal The optional motion attachment is last in the main view only. */
  motionTarget?: RenderTarget
  diffuseTarget?: RenderTarget
  private bounce?: DiffuseBounce
  private caustics?: ProjectedCaustics
  private face = 0
  private encoder?: GPUCommandEncoder
  private pass?: GPURenderPassEncoder
  private layout!: TargetLayout
  private images!: TextureStore
  private geometry!: GeometryStore
  private programs!: Programs
  private current!: GPUDevice
  private disposed = false
  lost = false
  onLoss?: () => void
  onRestore?: () => void
  onOutputChange?: () => void
  onError?: (error: Error) => void

  static create(canvas: HTMLCanvasElement, device: GPUDevice, output: Output | 'auto', hardwareOnly: boolean) {
    const ctx = canvas.getContext('webgpu')
    if (!ctx) throw Error('WebGPU canvas unavailable')
    return new WebGPUDriver(canvas, ctx, device, output, hardwareOnly)
  }
  private constructor(
    readonly domElement: HTMLCanvasElement,
    private readonly context: GPUCanvasContext,
    device: GPUDevice,
    private readonly preference: Output | 'auto',
    private readonly hardwareOnly: boolean,
  ) {
    this.install(device)
    if (preference === 'auto') this.range.addEventListener('change', this.configure)
  }
  get device() {
    return this.current
  }
  get capabilities() {
    return { maxTextureSize: this.current.limits.maxTextureDimension2D }
  }
  get output(): Output {
    return this.format === 'rgba16float' ? 'hdr' : 'sdr'
  }
  getContext() {
    return this.context
  }

  private configure = () => {
    if (this.disposed || this.lost) return
    const previous = this.format
    const hdr = this.preference === 'hdr' || (this.preference === 'auto' && this.range.matches)
    this.format = navigator.gpu.getPreferredCanvasFormat()
    const base: GPUCanvasConfiguration = {
      device: this.current,
      format: this.format,
      alphaMode: 'opaque',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    }
    if (hdr && this.context.getConfiguration) {
      try {
        this.context.configure({ ...base, format: 'rgba16float', toneMapping: { mode: 'extended' } })
        if (this.context.getConfiguration()?.toneMapping?.mode === 'extended') this.format = 'rgba16float'
      } catch {
        // Older implementations only accept the preferred SDR format.
      }
    }
    if (this.format !== 'rgba16float') this.context.configure(base)
    if (previous !== this.format) this.onOutputChange?.()
  }
  private report = (error: Error) => {
    if (this.onError) this.onError(error)
    else console.error(error)
  }
  private uncaptured = (event: GPUUncapturedErrorEvent) => {
    event.preventDefault()
    if (!this.disposed && !this.lost) this.report(Error('Tea WebGPU: ' + event.error.message))
  }
  private install(device: GPUDevice) {
    this.current = device
    this.lost = false
    device.addEventListener('uncapturederror', this.uncaptured)
    this.images = new TextureStore(device)
    this.geometry = new GeometryStore(device)
    this.programs = new Programs(device, this.images)
    this.configure()
    void device.lost.then(async info => {
      if (this.disposed || device !== this.current) return
      this.lost = true
      this.onLoss?.()
      this.release()
      try {
        const next = await requestWebGPUDevice(this.hardwareOnly)
        if (this.disposed) {
          next.destroy()
          return
        }
        this.install(next)
        this.onRestore?.()
      } catch (error) {
        this.report(Error('Could not restore WebGPU after ' + info.reason + ': ' + String(error)))
      }
    })
  }

  setSize(width: number, height: number, _style?: boolean) {
    if (this.domElement.width !== width) this.domElement.width = width
    if (this.domElement.height !== height) this.domElement.height = height
  }
  getDrawingBufferSize(size: Vector2) {
    return size.set(this.domElement.width, this.domElement.height)
  }

  private commands() {
    return (this.encoder ??= this.current.createCommandEncoder({ label: 'Tea frame' }))
  }
  private end() {
    if (!this.pass) return
    this.pass.end()
    this.pass = undefined
    const t = this.target
    if (t && t.texture.generateMipmaps && (!('isWebGLCubeRenderTarget' in t) || this.face === 5)) {
      this.images.mips(this.commands(), this.images.target(t).colors[0])
    }
  }
  private begin(clear = false) {
    if (this.pass) return this.pass
    const target = this.target
    const attachments = target ? this.images.target(target) : undefined
    const views = attachments
      ? attachments.colors.map(image => image.layers[this.face])
      : [this.context.getCurrentTexture().createView()]
    const depth = attachments?.depth
    this.layout = {
      formats: attachments ? attachments.colors.map(image => image.gpu.format) : [this.format],
      depth: !!depth,
      canvas: !target,
      motion: target === this.motionTarget,
      diffuse: target === this.diffuseTarget,
    }
    const pass = this.commands().beginRenderPass({
      label: target?.texture.name || (!target ? 'Tea presentation' : 'Tea offscreen'),
      colorAttachments: views.map(view => ({
        view,
        clearValue: [0, 0, 0, 0],
        loadOp: clear || !target ? 'clear' : 'load',
        storeOp: 'store',
      })),
      depthStencilAttachment: depth
        ? {
            view: depth.layers[0],
            depthClearValue: 1,
            depthLoadOp: clear ? 'clear' : 'load',
            depthStoreOp: 'store',
          }
        : undefined,
    })
    if (target?.scissorTest) {
      const { x, y, z, w } = target.scissor
      pass.setScissorRect(x, y, z, w)
    }
    return (this.pass = pass)
  }

  setRenderTarget(target: RenderTarget | null, face = 0) {
    if (target !== this.target || this.face !== face) this.end()
    this.target = target
    this.face = face
  }
  clear() {
    this.end()
    this.begin(true)
  }
  initRenderTarget(t: RenderTarget) {
    this.images.target(t)
  }
  initTexture(t: Texture) {
    this.images.get(t)
  }
  copyTextureToTexture(source: Texture, destination: Texture, _region?: null, offset?: Vector2) {
    this.end()
    this.images.copy(this.commands(), source, destination, offset)
  }

  projectCaustics(
    slot: number,
    body: WaterSurface,
    grid: Texture,
    weather: Texture,
    sun: Vector3,
    resolution: number,
    settings: Vector4,
  ) {
    this.end()
    this.caustics ??= new ProjectedCaustics(this.current, this.images)
    this.programs.parameters.useCaustics(this.caustics.density)
    this.caustics.run(this.commands(), slot, body, grid, weather, sun, resolution, settings)
  }

  indirect(
    frame: RenderTarget,
    target: RenderTarget,
    camera: PerspectiveCamera,
    jitter: Vector2,
    phase: number,
    taps: number,
  ) {
    this.end()
    this.bounce ??= new DiffuseBounce(this.current, this.images)
    this.bounce.run(this.commands(), frame, target, camera, jitter, phase, taps)
  }

  private gather = (node: Object3D) => {
    if (!(node.layers.mask & this.layerMask) || !(node instanceof Mesh || node instanceof Points)) return
    if (!(node.material instanceof RawShaderMaterial))
      throw Error('Custom Three.js materials require the WebGL2 backend')
    if (!node.material.visible) return
    if (node.frustumCulled && !this.frustum.intersectsObject(node)) return
    const item = (this.queue[this.draws] ??= { object: node, z: 0 })
    item.object = node
    item.z = node.material.transparent
      ? this.center.setFromMatrixPosition(node.matrixWorld).applyMatrix4(this.vp).z
      : -2
    this.draws++
  }
  render(scene: Object3D, camera: Camera) {
    scene.updateMatrixWorld()
    if (!camera.parent) camera.updateMatrixWorld()
    this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    this.frustum.setFromProjectionMatrix(this.vp)
    this.draws = 0
    this.layerMask = camera.layers.mask
    scene.traverseVisible(this.gather)
    this.queue.length = this.draws
    if (!this.draws) return
    if (this.draws > 1) this.queue.sort(byPass)
    const pass = this.begin()
    for (let i = 0; i < this.draws;) {
      const { object } = this.queue[i++]
      const { material, geometry } = object
      const points = object instanceof Points,
        batch = object instanceof StaticBatch ? object : undefined
      // Only cooked world geometry uses the transform buffer. Group the
      // same opaque model part after visibility testing, in every pass.
      // Keep glass sorted and procedural instance IDs local to each draw.
      const models = geometry.hasAttribute('pigment') ? this.models : undefined
      if (models) {
        models.length = 0
        models.push(object)
        if (!batch && !material.transparent) {
          while (i < this.draws && models.length < maxInstances) {
            const next = this.queue[i].object
            if (
              next.geometry !== geometry ||
              next.material !== material ||
              next.renderOrder !== object.renderOrder ||
              next instanceof StaticBatch
            )
              break
            models.push(next)
            i++
          }
        }
      }
      const { inputs, firstInstance } = this.programs.bind(
        pass,
        geometry,
        models,
        material,
        camera,
        this.layout,
        points,
      )
      this.geometry.draw(
        pass,
        geometry,
        inputs,
        points,
        batch,
        this.info.render,
        models?.length ?? 1,
        firstInstance,
      )
    }
    this.models.length = 0
  }

  submit() {
    this.end()
    if (this.encoder) {
      this.programs.parameters.submit()
      this.current.queue.submit([this.encoder.finish()])
      this.encoder = undefined
    }
    this.images.collect()
    this.geometry.collect()
  }

  /** Like the internal render targets, the staged image has bottom-up rows. */
  async readRenderTargetPixelsAsync(
    target: RenderTarget,
    x: number,
    y: number,
    width: number,
    height: number,
    pixels: Uint8Array | Uint16Array,
  ) {
    this.end()
    const texture = this.images.get(target.texture).gpu
    const stride = width * 4 * pixels.BYTES_PER_ELEMENT
    if (
      texture.format !== (pixels instanceof Uint16Array ? 'rgba16float' : 'rgba8unorm') ||
      pixels.byteLength < stride * height
    )
      throw Error('Readback array does not match the render target')
    const pitch = Math.ceil(stride / 256) * 256
    const buffer = this.current.createBuffer({
      label: 'Tea still',
      size: pitch * height,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    })
    try {
      this.commands().copyTextureToBuffer({ texture, origin: [x, y] }, { buffer, bytesPerRow: pitch }, [
        width,
        height,
      ])
      this.submit()
      await buffer.mapAsync(GPUMapMode.READ)
      const bytes = new Uint8Array(buffer.getMappedRange())
      const dest = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength)
      for (let j = 0; j < height; j++) dest.set(bytes.subarray(j * pitch, j * pitch + stride), j * stride)
      buffer.unmap()
      return pixels
    } finally {
      buffer.destroy()
    }
  }
  resetState() {
    if (!this.lost) this.submit()
    this.target = null
    this.face = 0
  }
  private release() {
    this.current.removeEventListener('uncapturederror', this.uncaptured)
    this.pass = this.encoder = undefined
    this.target = null
    this.face = 0
    this.queue.length = this.models.length = 0
    this.caustics?.dispose()
    this.caustics = undefined
    this.bounce?.dispose()
    this.bounce = undefined
    this.images.dispose()
    this.geometry.dispose()
    this.programs.dispose()
  }
  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.range.removeEventListener('change', this.configure)
    this.release()
    this.context.unconfigure()
    this.current.destroy()
  }
}
