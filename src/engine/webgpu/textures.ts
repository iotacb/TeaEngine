import {
  FloatType,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  NearestFilter,
  RedFormat,
  RGFormat,
  RepeatWrapping,
  type RenderTarget,
  type Texture,
  type Vector2,
} from 'three'
import filter from './mips.wgsl?raw'

type Image = {
  data: Uint8Array<ArrayBuffer> | Float32Array<ArrayBuffer>
  width: number
  height: number
  depth?: number
}
type Mip = { pipeline: GPUComputePipeline; groups: GPUBindGroup[] }
export type ImageView = {
  id: number
  gpu: GPUTexture
  view: GPUTextureView
  layers: GPUTextureView[]
  sampler: GPUSampler
  version: number
  material?: number
  mips?: Mip
}
export type Attachments = { colors: ImageView[]; depth?: ImageView }

function format(t: Texture): GPUTextureFormat {
  if (t.type === FloatType) return t.format === RedFormat ? 'r32float' : 'rgba32float'
  if (t.type === HalfFloatType) return 'rgba16float'
  if (t.format === RGFormat) return 'rg8unorm'
  return t.format === RedFormat ? 'r8unorm' : 'rgba8unorm'
}
const sizeOf = (fmt: GPUTextureFormat) =>
  fmt === 'r8unorm' ? 1 : fmt === 'rg8unorm' ? 2 : fmt === 'rgba32float' ? 16 : fmt === 'rgba16float' ? 8 : 4

/** Back the existing renderer's texture descriptors with native WebGPU
 * resources. The descriptors stay CPU-side through resize and device loss. */
export class TextureStore {
  private serial = 0
  private readonly images = new Map<Texture, ImageView>()
  private readonly targets = new Map<RenderTarget, Attachments>()
  private readonly placeholders = new Map<string, ImageView>()
  private readonly pyramid = new Map<string, GPUComputePipeline>()
  private readonly samplers = new Map<string, GPUSampler>()
  private readonly retired: GPUTexture[] = []
  private readonly linear: GPUSampler

  constructor(private readonly device: GPUDevice) {
    this.linear = device.createSampler({ minFilter: 'linear', magFilter: 'linear' })
  }

  private sampler(t?: Texture, depth = false) {
    const addressModeU = t?.wrapS === RepeatWrapping ? 'repeat' : 'clamp-to-edge'
    const addressModeV = t?.wrapT === RepeatWrapping ? 'repeat' : 'clamp-to-edge'
    const compare = depth && t && 'compareFunction' in t && t.compareFunction != null ? 'less-equal' : undefined
    const linear = !!t && (t.magFilter === LinearFilter || t.minFilter === LinearMipmapLinearFilter)
    const minFilter = t?.minFilter === NearestFilter ? 'nearest' : linear ? 'linear' : 'nearest'
    const magFilter = linear ? 'linear' : 'nearest'
    const mipmapFilter = t?.minFilter === LinearMipmapLinearFilter ? 'linear' : 'nearest'
    const maxAnisotropy = mipmapFilter === 'linear' ? Math.max(1, Math.min(t?.anisotropy ?? 1, 16)) : 1
    const key = [addressModeU, addressModeV, compare, minFilter, magFilter, mipmapFilter, maxAnisotropy].join('/')
    let sampler = this.samplers.get(key)
    if (!sampler) {
      sampler = this.device.createSampler({
        addressModeU,
        addressModeV,
        minFilter,
        magFilter,
        mipmapFilter,
        maxAnisotropy,
        compare,
      })
      this.samplers.set(key, sampler)
    }
    return sampler
  }

  private allocate(
    width: number,
    height: number,
    layers: number,
    dimension: GPUTextureViewDimension,
    fmt: GPUTextureFormat,
    t?: Texture,
    attachment = false,
  ) {
    const mipLevelCount = t?.generateMipmaps ? 1 + Math.floor(Math.log2(Math.max(width, height))) : 1
    const usage =
      GPUTextureUsage.TEXTURE_BINDING |
      GPUTextureUsage.COPY_DST |
      (attachment ? GPUTextureUsage.RENDER_ATTACHMENT : 0) |
      (attachment || dimension === '2d-array' ? GPUTextureUsage.COPY_SRC : 0) |
      (mipLevelCount > 1 || t?.userData.storage ? GPUTextureUsage.STORAGE_BINDING : 0)
    const gpu = this.device.createTexture({
      label: t?.name || 'Tea ' + fmt + ' ' + width + '×' + height,
      size: [width, height, layers],
      format: fmt,
      dimension: dimension === '3d' ? '3d' : '2d',
      usage,
      mipLevelCount,
    })
    const record: ImageView = {
      id: ++this.serial,
      gpu,
      view: gpu.createView({ dimension }),
      version: -1,
      material: t?.userData.albedo ? -1 : t?.userData.reliefLayers,
      layers: attachment
        ? Array.from({ length: layers }, (_, i) =>
            gpu.createView({
              dimension: '2d',
              baseArrayLayer: i,
              arrayLayerCount: 1,
              mipLevelCount: 1,
            }),
          )
        : [],
      sampler: this.sampler(t, fmt === 'depth32float'),
    }
    if (t) this.images.set(t, record)
    return record
  }

  target(target: RenderTarget) {
    let frame = this.targets.get(target)
    if (!frame) {
      const { width, height } = target
      const cube = 'isWebGLCubeRenderTarget' in target
      const colors = target.textures.map(t =>
        this.allocate(width, height, cube ? 6 : 1, cube ? 'cube' : '2d', format(t), t, true),
      )
      const depth = target.depthBuffer
        ? this.allocate(width, height, 1, '2d', 'depth32float', target.depthTexture ?? undefined, true)
        : undefined
      frame = { colors, depth }
      this.targets.set(target, frame)
      target.addEventListener('dispose', this.releaseTarget)
    }
    return frame
  }

  private releaseTarget = ({ target }: { target: RenderTarget }) => {
    const frame = this.targets.get(target)
    if (!frame) return
    for (const image of frame.colors) this.retired.push(image.gpu)
    if (frame.depth) this.retired.push(frame.depth.gpu)
    for (const t of target.textures) this.images.delete(t)
    if (target.depthTexture) this.images.delete(target.depthTexture)
    this.targets.delete(target)
    target.removeEventListener('dispose', this.releaseTarget)
  }
  private releaseImage = ({ target }: { target: Texture }) => {
    const image = this.images.get(target)
    if (image) this.retired.push(image.gpu)
    this.images.delete(target)
    target.removeEventListener('dispose', this.releaseImage)
  }
  collect() {
    // A resize can release a view while an earlier pass using it is
    // still being encoded. Retire only after that encoder is submitted.
    for (const texture of this.retired) texture.destroy()
    this.retired.length = 0
  }

  private upload(view: ImageView, t: Texture, offset?: Vector2) {
    const { data, width, height, depth } = t.image as Image
    if (!data) throw Error('Missing pixels for ' + t.name)
    this.device.queue.writeTexture(
      { texture: view.gpu, origin: [offset?.x ?? 0, offset?.y ?? 0, 0] },
      data,
      { bytesPerRow: width * sizeOf(view.gpu.format), rowsPerImage: height },
      [width, height, depth ?? 1],
    )
  }

  get(t: Texture) {
    if (t.renderTarget) this.target(t.renderTarget)
    let view = this.images.get(t)
    if (!view) {
      const { width, height, depth } = t.image as Image
      const dim = 'isData3DTexture' in t ? '3d' : 'isDataArrayTexture' in t ? '2d-array' : '2d'
      view = this.allocate(width, height, depth ?? 1, dim, format(t), t)
      t.addEventListener('dispose', this.releaseImage)
    }
    // Three replaces the texture of a cube target during construction.
    // Its back-reference can be absent even after all six faces were drawn.
    if (!view.layers.length && view.version !== t.version) {
      this.upload(view, t)
      view.version = t.version
      if (view.gpu.mipLevelCount > 1) {
        const encoder = this.device.createCommandEncoder({ label: 'Tea material mipmaps' })
        this.mips(encoder, view)
        this.device.queue.submit([encoder.finish()])
      }
    }
    return view
  }

  sample(texture: Texture | null | undefined, type: string) {
    if (texture && (!texture.isRenderTargetTexture || texture.renderTarget || this.images.has(texture)))
      return this.get(texture)
    let dummy = this.placeholders.get(type)
    if (!dummy) {
      const dim =
        type === 'texture_cube'
          ? 'cube'
          : type === 'texture_3d'
            ? '3d'
            : type === 'texture_2d_array'
              ? '2d-array'
              : '2d'
      dummy = this.allocate(
        1,
        1,
        dim === 'cube' ? 6 : 1,
        dim,
        type === 'texture_depth_2d' ? 'depth32float' : 'rgba8unorm',
      )
      this.placeholders.set(type, dummy)
    }
    return dummy
  }

  copy(encoder: GPUCommandEncoder, source: Texture, destination: Texture, offset?: Vector2) {
    const target = this.get(destination)
    if (!source.renderTarget) {
      this.upload(target, source, offset)
      return
    }
    const from = this.get(source).gpu
    encoder.copyTextureToTexture({ texture: from }, { texture: target.gpu }, [from.width, from.height])
  }

  private chain(gpu: GPUTexture, material = 0) {
    const key = gpu.format + '/' + material
    let pipeline = this.pyramid.get(key)
    if (!pipeline) {
      const module = this.device.createShaderModule({
        label: 'Tea downsample',
        code: filter.replace('FORMAT', gpu.format),
      })
      pipeline = this.device.createComputePipeline({
        label: 'Tea downsample',
        layout: 'auto',
        compute: { module, entryPoint: 'downsample', constants: { material } },
      })
      this.pyramid.set(key, pipeline)
    }
    const groups: GPUBindGroup[] = []
    const level = (baseMipLevel: number) =>
      gpu.createView({ dimension: '2d-array', baseMipLevel, mipLevelCount: 1 })
    for (let i = 1; i < gpu.mipLevelCount; i++) {
      groups.push(
        this.device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: level(i - 1) },
            { binding: 1, resource: this.linear },
            { binding: 2, resource: level(i) },
          ],
        }),
      )
    }
    return { pipeline, groups }
  }
  mips(encoder: GPUCommandEncoder, view: ImageView) {
    const { gpu } = view
    if (gpu.mipLevelCount === 1) return
    const { pipeline, groups } = (view.mips ??= this.chain(gpu, view.material))
    const pass = encoder.beginComputePass({ label: 'Tea mip pyramid' })
    pass.setPipeline(pipeline)
    for (let i = 1; i < gpu.mipLevelCount; i++) {
      pass.setBindGroup(0, groups[i - 1])
      pass.dispatchWorkgroups(
        Math.max(1, Math.ceil((gpu.width >> i) / 8)),
        Math.max(1, Math.ceil((gpu.height >> i) / 8)),
        gpu.depthOrArrayLayers,
      )
    }
    pass.end()
  }
  dispose() {
    for (const target of this.targets.keys()) this.releaseTarget({ target })
    for (const target of this.images.keys()) this.releaseImage({ target })
    for (const t of this.placeholders.values()) t.gpu.destroy()
    this.placeholders.clear()
    this.samplers.clear()
    this.pyramid.clear()
    this.collect()
  }
}
