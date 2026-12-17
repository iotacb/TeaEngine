import {
  AdditiveBlending,
  CustomBlending,
  BackSide,
  DoubleSide,
  ZeroFactor,
  type BufferGeometry,
  type RawShaderMaterial,
  type Camera,
  type Object3D,
} from 'three'
import { unpackShaders, type Library } from './library'
import archive from 'virtual:tea-wgsl'
import { ParametersBuffer } from './parameters'
import { vertexLayout } from './geometry'
import type { ImageView, TextureStore } from './textures'

type Stage = Library['stages'][number]
type Input = Stage['textures'][number]
export type TargetLayout = {
  formats: GPUTextureFormat[]
  depth: boolean
  canvas: boolean
  motion: boolean
  diffuse: boolean
}
type Pipeline = {
  pipeline: GPURenderPipeline
  layout: GPUBindGroupLayout
  vertex: Stage
  fragment: Stage
  images: Input[]
  cache: WeakMap<RawShaderMaterial, { group: GPUBindGroup; ids: number[] }>
}
let shared: Library | undefined

function key(mat: RawShaderMaterial, target: TargetLayout) {
  const { name, defines: d } = mat
  const inspect =
    name === 'out' || name === 'display' ? d.INSPECT : target.formats.length > 1 + Number(target.motion)
  const world = name === 'opaque' || name === 'cut'
  const motion = target.motion && world
  return (
    name +
    (inspect ? ':INSPECT' : '') +
    (d.SOLAR_TAPS ? ':SOLAR' : '') +
    (motion ? ':MOTION' : '') +
    (target.diffuse && (world || name === 'glass') ? ':DIFFUSE' : '') +
    (d.MOBILE_AA ? ':MOBILE_AA' : '') +
    (d.ROCK_BED ? ':ROCK_BED' : '') +
    (target.canvas ? ':CANVAS' : '')
  )
}

function bindings(inputs: Input[], visibility: GPUShaderStageFlags) {
  const entries: GPUBindGroupLayoutEntry[] = []
  for (const { binding, type, sampler, name } of inputs) {
    const viewDimension =
      type === 'texture_3d'
        ? '3d'
        : type === 'texture_2d_array'
          ? '2d-array'
          : type === 'texture_cube'
            ? 'cube'
            : '2d'
    const depth = type === 'texture_depth_2d'
    const compare = name === 'tShadow' || name === 'tTorch' || name === 'tDynamic'
    entries.push({
      binding,
      visibility,
      texture: { viewDimension, sampleType: depth ? 'depth' : sampler ? 'float' : 'unfilterable-float' },
    })
    if (sampler)
      entries.push({
        binding: binding + 1,
        visibility,
        sampler: { type: compare ? 'comparison' : depth ? 'non-filtering' : 'filtering' },
      })
  }
  return entries
}

function blend(m: RawShaderMaterial): GPUBlendState | undefined {
  if (!m.transparent) return
  const additive = m.blending === AdditiveBlending
  const color: GPUBlendComponent = { srcFactor: 'src-alpha', dstFactor: additive ? 'one' : 'one-minus-src-alpha' }
  if (m.blending === CustomBlending) {
    // Rain suppresses history, while a cascade retains a quarter of its
    // coverage to distinguish spray from independently moving geometry.
    const rain = m.blendSrcAlpha === ZeroFactor
    return {
      color,
      alpha: { srcFactor: rain ? 'zero' : 'constant', dstFactor: rain ? 'zero' : 'one-minus-src-alpha' },
    }
  }
  return { color, alpha: additive ? color : { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } }
}

export class Programs {
  private readonly data = (shared ??= unpackShaders(archive))
  private readonly modules = new Map<number, GPUShaderModule>()
  private readonly pipelines = new Map<string, Pipeline>()
  readonly parameters: ParametersBuffer
  constructor(
    private readonly device: GPUDevice,
    private readonly textures: TextureStore,
  ) {
    this.parameters = new ParametersBuffer(device, Math.max(...this.data.stages.map(s => s.size)))
  }
  private shader(index: number, label: string) {
    let module = this.modules.get(index)
    if (!module) {
      module = this.device.createShaderModule({ label, code: this.data.stages[index].code })
      this.modules.set(index, module)
    }
    return module
  }
  private create(
    name: string,
    geometry: BufferGeometry,
    material: RawShaderMaterial,
    target: TargetLayout,
    points: boolean,
  ) {
    const shaders = this.data.programs[name]
    if (!shaders)
      throw Error('Unknown WebGPU pass "' + name + '". Use the WebGL2 backend for custom Three.js shaders.')
    const [vs, fs] = shaders
    const vertex = this.data.stages[vs],
      fragment = this.data.stages[fs]
    const layout = this.device.createBindGroupLayout({
      label: name + ' images',
      entries: [
        ...bindings(vertex.textures, GPUShaderStage.VERTEX),
        ...bindings(fragment.textures, GPUShaderStage.FRAGMENT),
      ],
    })
    const pipeline = this.device.createRenderPipeline({
      label: 'Tea ' + name,
      layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.parameters.layout, layout] }),
      vertex: {
        module: this.shader(vs, name + ' vertex'),
        entryPoint: 'main',
        buffers: vertexLayout(geometry, vertex.inputs, points),
      },
      fragment: {
        module: this.shader(fs, name + ' fragment'),
        entryPoint: 'main',
        targets: target.formats.map((format, index) => {
          // A transparent layer or spray must not overwrite the motion
          // of the opaque object behind it. Depth validates coverage later.
          const velocity = target.motion && index === target.formats.length - 1
          const diffuse = target.diffuse && index === 2
          const write =
            material.colorWrite &&
            (!velocity || name.includes(':MOTION')) &&
            (!diffuse || name.includes(':DIFFUSE'))
          return {
            format,
            blend: velocity || diffuse ? undefined : blend(material),
            writeMask: write ? GPUColorWrite.ALL : 0,
          }
        }),
      },
      primitive: {
        topology: points ? 'triangle-strip' : 'triangle-list',
        frontFace: 'cw',
        cullMode: material.side === DoubleSide ? 'none' : material.side === BackSide ? 'front' : 'back',
      },
      depthStencil: target.depth
        ? {
            format: 'depth32float',
            depthWriteEnabled: material.depthWrite,
            depthCompare: material.depthTest ? 'less-equal' : 'always',
          }
        : undefined,
    })
    return {
      pipeline,
      layout,
      vertex,
      fragment,
      images: [...vertex.textures, ...fragment.textures],
      cache: new WeakMap(),
    }
  }

  private readonly sampled: ImageView[] = []
  private images(program: Pipeline, mat: RawShaderMaterial) {
    const { images, cache } = program
    const prev = cache.get(mat)
    let changed = !prev
    for (let i = 0; i < images.length; i++) {
      const { name, type } = images[i]
      const view = this.textures.sample(mat.uniforms[name]?.value, type)
      if (!changed && prev!.ids[i] !== view.id) changed = true
      this.sampled[i] = view
    }
    if (!changed) return prev!.group
    const entries: GPUBindGroupEntry[] = [],
      ids: number[] = []
    for (let i = 0; i < images.length; i++) {
      const { binding, sampler } = images[i]
      const image = this.sampled[i]
      entries.push({ binding, resource: image.view })
      if (sampler) entries.push({ binding: binding + 1, resource: image.sampler })
      ids.push(image.id)
    }
    const group = this.device.createBindGroup({ label: mat.name, layout: program.layout, entries })
    cache.set(mat, { group, ids })
    return group
  }

  bind(
    pass: GPURenderPassEncoder,
    geometry: BufferGeometry,
    models: readonly Object3D[] | undefined,
    mat: RawShaderMaterial,
    camera: Camera,
    target: TargetLayout,
    points: boolean,
  ) {
    const name = key(mat, target)
    const id = [
      name,
      ...target.formats,
      target.depth,
      target.motion,
      target.diffuse,
      mat.colorWrite,
      mat.transparent,
      mat.depthWrite,
      mat.depthTest,
      mat.side,
      mat.blending,
      mat.blendSrcAlpha,
    ].join('/')
    let program = this.pipelines.get(id)
    if (!program) {
      program = this.create(name, geometry, mat, target, points)
      this.pipelines.set(id, program)
    }
    pass.setPipeline(program.pipeline)
    if (mat.blending === CustomBlending) pass.setBlendConstant([0, 0, 0, mat.blendAlpha])
    const firstInstance = this.parameters.bind(
      pass,
      program.vertex,
      program.fragment,
      mat,
      camera,
      models,
      name.includes(':MOTION'),
    )
    pass.setBindGroup(1, this.images(program, mat))
    return { inputs: program.vertex.inputs, firstInstance }
  }
  dispose() {
    this.parameters.dispose()
    this.modules.clear()
    this.pipelines.clear()
    this.sampled.length = 0
  }
}
