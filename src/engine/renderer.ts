import {
  WebGLRenderer,
  WebGLRenderTarget,
  HalfFloatType,
  FloatType,
  UnsignedByteType,
  UnsignedIntType,
  RedFormat,
  DepthTexture,
  LessEqualCompare,
  LinearFilter,
  NearestFilter,
  LinearMipmapLinearFilter,
  Mesh,
  Box3,
  Group,
  BufferGeometry,
  Float32BufferAttribute,
  Scene,
  Camera,
  PerspectiveCamera,
  OrthographicCamera,
  RawShaderMaterial,
  GLSL3,
  DoubleSide,
  Vector2,
  Vector3,
  Vector4,
  Matrix4,
  Quaternion,
  Points,
  AdditiveBlending,
  type IUniform,
} from 'three'
import { Kind, type V3, type Light } from './types'
import { deviceLost, isWebGPU, type Backend, type DrawDevice, type Output } from './device'
import type { WebGPUDriver } from './webgpu/driver'
import type { Content } from './load'
import { Visibility } from './visibility'
import { Environment } from './environment'
import { RainField } from './rain'
import type { Weather } from './weather'
import transport from './shaders/irradiance.glsl?raw'
import shelterGLSL from './shaders/shelter.glsl?raw'
import { Reflections } from './reflections'
import { ReflectionWindow } from './reflection-window'
import { ViewCache } from './view-cache'
import { StaticBatch } from './static-batch'
import { WaterField } from './water'
import { WetAtlas } from './wetness'
import { Vapour, type VapourOptions } from './vapour'
import vapourGLSL from './shaders/vapour.glsl?raw'
import { WaterPass } from './water-pass'
import caustics from './shaders/caustics.glsl?raw'
import room from './shaders/room.glsl?raw'
import { Optics } from './optics'
import { Sensor } from './sensor'
import { MaterialFinishes } from './finishes'
import { GlassPass } from './glass'
import { printSize, readEXR, readStill, type StillOptions } from './still'
import { ActorLayer, type Pass } from './actors'
import { ClothField } from './cloth'
import { ClothPass } from './cloth-pass'
import { clamp, random } from './math'
import { defaults } from './look'
export { defaults, type Look } from './look'
import screenVS from './shaders/screen.vert?raw'
import worldVS from './shaders/world.vert?raw'
import worldFS from './shaders/world.frag?raw'
import hybridFS from './shaders/hybrid.frag?raw'
import skyFS from './shaders/sky.frag?raw'
import airFS from './shaders/air.frag?raw'
import bloomFS from './shaders/bloom.frag?raw'
import haloFS from './shaders/halo.frag?raw'
import depthFS from './shaders/depth.frag?raw'
import adaptFS from './shaders/exposure.frag?raw'
import opticsGLSL from './shaders/optics.glsl?raw'
import negativeFS from './shaders/negative.frag?raw'
import bokehFS from './shaders/bokeh.frag?raw'
import grain from './shaders/grain.glsl?raw'
import finishFS from './shaders/finish.frag?raw'
import historyFS from './shaders/history.frag?raw'
import displayFS from './shaders/display.frag?raw'
import motesVS from './shaders/motes.vert?raw'
import motesFS from './shaders/motes.frag?raw'

const subpixels = [
  [-0.375, 0.125],
  [0.125, -0.375],
  [-0.125, -0.125],
  [0.375, 0.375],
  [-0.4375, -0.3125],
  [0.0625, 0.1875],
  [-0.1875, 0.4375],
  [0.3125, -0.0625],
]
// Low-discrepancy R2 sequence for long stationary histories. Stills
// retain their centred four/eight sample pattern on both backends.
const temporalSamples = Array.from({ length: 32 }, (_, i) => [
  ((0.5 + (i + 1) * 0.75487766625) % 1) - 0.5,
  ((0.5 + (i + 1) * 0.569840291) % 1) - 0.5,
])

// Allocate for the largest field once. Quality changes only adjust the
// draw range and the first vertex of the denser indoor field.
const motesPerField = { normal: [1480, 4700], compact: [700, 2520] } as const

export const profiles = {
  compact: { pixels: 700000, shadow: 2048, torch: 512, reflection: 0.36, air: 0.34, steps: 24, ao: 6, detail: 22 },
  balanced: {
    pixels: 1560000,
    shadow: 3072,
    torch: 768,
    reflection: 0.46,
    air: 0.46,
    steps: 42,
    ao: 10,
    detail: 29,
  },
  high: { pixels: 3000000, shadow: 4096, torch: 1024, reflection: 0.55, air: 0.55, steps: 64, ao: 14, detail: 34 },
  ultra: { pixels: 8294400, shadow: 6144, torch: 1280, reflection: 0.7, air: 0.67, steps: 90, ao: 18, detail: 48 },
}
export type Quality = keyof typeof profiles
// Channel numbers shared with world.frag and finish.frag.
export const channels = {
  indirect: 0,
  albedo: 1,
  normal: 2,
  sun: 3,
  shadow: 4,
  specular: 5,
  roughness: 6,
  source: 7,
  ao: 8,
  air: 9,
  depth: 10,
  metalness: 11,
  wetness: 12,
  clearcoat: 13,
} as const
export type Channel = keyof typeof channels

const bias = new Matrix4().makeScale(0.5, 0.5, 0.5).setPosition(0.5, 0.5, 0.5)
function shadowTarget(size: number) {
  const target = new WebGLRenderTarget(size, size, { format: RedFormat })
  const depth = new DepthTexture(size, size, UnsignedIntType)
  depth.minFilter = depth.magFilter = LinearFilter
  depth.compareFunction = LessEqualCompare
  target.depthTexture = depth
  return target
}
const vec = (v: V3) => new Vector3(...v)
const rect = (w: number, h: number, scale: number): [number, number] => [
  Math.max(1, Math.round(w * scale)),
  Math.max(1, Math.round(h * scale)),
]
const linear = `
precision highp float;
vec3 packLight(vec3 x){return x;}
vec3 unpackLight(vec3 x){return x;}
`
const encoded = `
precision highp float;
vec3 packLight(vec3 x){return sqrt(max(x,vec3(0.))/(1.+max(x,vec3(0.))));}
vec3 unpackLight(vec3 x){return x*x/max(vec3(.015),1.-x*x);}
`
export class TeaRenderer {
  readonly gpu: DrawDevice
  get backend(): Backend {
    return isWebGPU(this.gpu) ? 'webgpu' : 'webgl2'
  }
  /** Canvas presentation, independent of linear lighting precision. */
  get output(): Output {
    return isWebGPU(this.gpu) ? this.gpu.output : 'sdr'
  }
  private headroom = 4
  /** Highlight ceiling relative to SDR white on an extended-range canvas. */
  get hdrHeadroom() {
    return this.headroom
  }
  set hdrHeadroom(peak: number) {
    if (!Number.isFinite(peak) || peak < 1 || peak > 8) throw Error('HDR headroom must be between 1 and 8')
    if (peak === this.headroom) return
    this.headroom = peak
    this.samples = 0
  }
  get lost() {
    return deviceLost(this.gpu)
  }
  readonly scene = new Scene()
  readonly camera = new PerspectiveCamera(65, 1, 0.045, 85)
  readonly sun: OrthographicCamera
  readonly torch = new PerspectiveCamera(74, 1, 0.065, 24)
  readonly look = { ...defaults }
  /** Strength of the direction response on baked surfaces. Zero restores scalar GI. */
  directionality = 1
  readonly optics = new Optics()
  readonly sensor = new Sensor()
  /** Use contrast-aware history clipping and cubic reconstruction in motion. */
  temporalDetail = true
  readonly motion = new Vector2()
  readonly content: Content
  readonly actors: ActorLayer
  readonly cloth = new ClothField()
  private readonly clothPass: ClothPass
  private readonly architecture = new Group()
  private readonly moving = new Group()
  private readonly movingBounds = new Box3()
  readonly water: WaterField
  readonly finishes: MaterialFinishes
  private waterPass?: WaterPass
  private readonly glassPass?: GlassPass
  readonly environment: Environment
  private rain?: RainField
  private readonly reflections: Reflections
  private readonly staticPieces: Content['pieces']
  private readonly movingShadow = shadowTarget(2)
  private readonly movingSun = new OrthographicCamera()
  private readonly movingMatrix = new Matrix4()
  private actorsDirty = true
  readonly floatHDR: boolean
  private readonly shadow: WebGLRenderTarget
  private readonly flashlight: WebGLRenderTarget
  /** Mix nearby screen-space hits into the fallback reflections. */
  reflectionMix = 1
  private bounceStrength = 0
  private readonly diffuse?: WebGLRenderTarget
  /** One short-range bounce from visible diffuse surfaces, in WebGPU hybrid worlds. */
  get screenBounce() {
    return this.bounceStrength
  }
  set screenBounce(value: number) {
    if (!Number.isFinite(value) || value < 0 || value > 2) throw Error('Screen bounce must be between 0 and 2')
    if (value === this.bounceStrength) return
    this.bounceStrength = value
    this.samples = 0
  }
  private readonly hybrid?: WebGLRenderTarget
  private wetAtlas?: WetAtlas
  private vapour?: Vapour
  /** One local 3D humidity volume. Replacing it releases its GPU storage. */
  mist(options: VapourOptions): Vapour
  mist(): undefined
  mist(options?: VapourOptions) {
    const next = options ? new Vapour(options) : undefined
    this.vapour?.dispose()
    this.vapour = next
    const u = this.uniforms
    u.tVapour.value = next?.texture ?? null
    u.uExtinction.value = next?.extinction ?? 0
    if (next) {
      u.uVapourMin.value = next.low
      u.uVapourScale.value = next.scale
      u.uVapourTint.value = next.tint
    }
    this.samples = 0
    return next
  }
  private readonly frame: WebGLRenderTarget
  private readonly negative: WebGLRenderTarget
  private readonly bokeh: WebGLRenderTarget
  private lastAperture = 0
  private readonly mirrors: WebGLRenderTarget[]
  private readonly mirrorCamera = new PerspectiveCamera()
  private readonly mirrorWindow = new ReflectionWindow()
  private readonly mirrorScales = [1, 1]
  private readonly cachedViews = [new ViewCache(), new ViewCache()]
  private readonly primary: Visibility
  private readonly secondary: Visibility
  private readonly mirrorVP = [new Matrix4(), new Matrix4()]
  private readonly developed = new WebGLRenderTarget(1, 1, { depthBuffer: false })
  private readonly historyTargets = [
    new WebGLRenderTarget(1, 1, { depthBuffer: false }),
    new WebGLRenderTarget(1, 1, { depthBuffer: false }),
  ]
  private readonly lastVP = new Matrix4()
  private readonly reproject = new Matrix4()
  private readonly subpixel = new Vector2()
  private samples = 0
  private compactAA = false
  private readonly priorEye = new Vector3()
  private readonly priorRotation = new Quaternion()
  private priorFocal = 0
  private readonly volume: WebGLRenderTarget
  private readonly bloom: WebGLRenderTarget
  private readonly halo = new WebGLRenderTarget(1, 1, { depthBuffer: false })
  private readonly exposure = [
    new WebGLRenderTarget(1, 1, { depthBuffer: false }),
    new WebGLRenderTarget(1, 1, { depthBuffer: false }),
  ]
  private readonly screen = new Scene()
  private readonly ortho = new Camera()
  private readonly fs: Mesh<BufferGeometry, RawShaderMaterial>
  private readonly batches: StaticBatch[] = []
  private readonly dust = new Scene()
  private readonly motes: Points<BufferGeometry, RawShaderMaterial>
  private readonly uniforms: Record<string, IUniform> = {}
  private readonly mat: Record<string, RawShaderMaterial>
  private readonly matrices = { sun: new Matrix4(), torch: new Matrix4(), cam: new Matrix4() }
  private readonly aim = new Vector3()
  private readonly temp = new Vector3()
  private readonly size = new Vector2()
  private readonly drawing = new Vector2()
  private readonly airSize = new Vector2()
  private readonly lens = new Vector2()
  private readonly nearFar = new Vector2()
  private shadowDirty = true
  private recaptureAt = 0
  private mirrorDirty = true
  private readonly lastTorch = new ViewCache()
  private index = 0
  private history = false
  quality: Quality
  scale = 1
  flash = 0
  channel: Channel = 'indirect'
  divider = 0.5
  constructor(
    canvas: HTMLCanvasElement,
    content: Content,
    quality: Quality,
    compat = false,
    readonly mobile = false,
    readonly inspectable = false,
    driver?: WebGPUDriver,
  ) {
    const gpu = (this.gpu =
      driver ??
      new WebGLRenderer({
        canvas,
        antialias: false,
        powerPreference: 'high-performance',
        alpha: false,
        stencil: false,
      }))
    if (!isWebGPU(gpu)) {
      gpu.autoClear = false
      gpu.info.autoReset = false
    } else {
      gpu.onOutputChange = this.resetHistory
      for (const t of [this.developed, this.halo, ...this.historyTargets]) t.texture.type = HalfFloatType
    }
    this.content = content
    const noise = content.weather.image
    if (!noise.data) throw Error('Missing weather pixels')
    this.finishes = new MaterialFinishes(content.world.finishes, () => {
      this.resetHistory()
      this.reflections.invalidate()
      for (const view of this.cachedViews) view.invalidate()
    })
    this.water = new WaterField(content.world, { ...noise, data: noise.data }, this.finishes)
    this.environment = new Environment(content, gpu)
    this.water.exposedAt = (x, y, z) => this.environment.shelter?.openAt(x, y, z) ?? true
    this.primary = new Visibility(content.world)
    this.secondary = new Visibility(content.world, false)
    this.quality = quality
    this.floatHDR =
      isWebGPU(gpu) ||
      (!compat &&
        (gpu.extensions.has('EXT_color_buffer_float') || gpu.extensions.has('EXT_color_buffer_half_float')))
    const type = this.floatHDR ? HalfFloatType : UnsignedByteType
    const { config, encoding } = content.world
    const { grid, lights, dustVolumes = [] } = config
    this.sun = new OrthographicCamera(-1, 1, 1, -1, 0.1, 105)
    this.shadow = shadowTarget(2)
    this.shadow.texture.minFilter = this.shadow.texture.magFilter = NearestFilter
    this.flashlight = shadowTarget(2)
    if (config.hybrid) this.hybrid = new WebGLRenderTarget(1, 1, { depthBuffer: false, type })
    const motion = isWebGPU(gpu) && content.pieces.some(piece => piece.part.model)
    const indirect = isWebGPU(gpu) && !!this.hybrid
    const surfaces = indirect ? 3 : inspectable || this.hybrid ? 2 : 1
    this.frame = new WebGLRenderTarget(1, 1, { type, count: surfaces + Number(motion) })
    if (motion) gpu.motionTarget = this.frame
    if (indirect) {
      gpu.diffuseTarget = this.frame
      this.frame.textures[2].type = UnsignedByteType
      this.diffuse = new WebGLRenderTarget(1, 1, { depthBuffer: false, type })
      this.diffuse.texture.name = 'Tea indirect radiance'
      this.diffuse.texture.userData.storage = true
    }
    if (inspectable || this.hybrid) this.frame.textures[1].type = UnsignedByteType
    this.frame.depthTexture = new DepthTexture(1, 1, UnsignedIntType)
    this.mirrors = [new WebGLRenderTarget(1, 1, { type }), new WebGLRenderTarget(1, 1, { type })]
    // Compute a new pyramid only on a mirror refresh. Distorted water
    // samples it anisotropically, even when reusing an older capture.
    if (isWebGPU(gpu) && this.hybrid) {
      for (const target of this.mirrors) {
        target.texture.generateMipmaps = true
        target.texture.minFilter = LinearMipmapLinearFilter
        target.texture.anisotropy = 4
      }
    }
    this.volume = new WebGLRenderTarget(1, 1, { depthBuffer: false, type })
    this.negative = new WebGLRenderTarget(1, 1, {
      type,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
    })
    this.bokeh = new WebGLRenderTarget(1, 1, { depthBuffer: false, type })
    this.bloom = new WebGLRenderTarget(1, 1, {
      depthBuffer: false,
      type,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
    })
    const params: Record<string, unknown> = {
      uOrigin: vec(encoding.origin),
      uStep: new Vector3(1, 1, 1).divide(vec(encoding.units)),
      uTexelStep: new Vector2(1 / encoding.texels[0], 1 / encoding.texels[1]),
      tAlbedo: content.albedo,
      tFinishes: this.finishes.texture,
      tGlassColor: null,
      uPaneClip: new Vector3(),
      tGlassDepth: null,
      tRelief: content.normal,
      tWeather: content.weather,
      tContact: content.contact,
      uContactScale: content.contact.image.width / content.contact.image.height,
      tMap: null,
      tProbes: null,
      tShadow: this.shadow.depthTexture,
      tBlockers: this.shadow.texture,
      uShadowExtent: new Vector3(),
      tTorch: this.flashlight.depthTexture,
      tScene: this.frame.texture,
      tDepth: this.frame.depthTexture,
      tDynamic: this.shadow.depthTexture,
      uDynamicMatrix: this.movingMatrix,
      uDynamic: 0,
      tAir: this.volume.texture,
      tBloom: this.bloom.texture,
      tHalo: this.halo.texture,
      tExposure: null,
      tNegative: this.negative.texture,
      tBokeh: null,
      tPrev: null,
      tInspection: this.frame.textures[1] ?? null,
      uChannel: 0,
      uHybrid: 1,
      uScreenBounce: 0,
      tBounceMaterial: indirect ? this.frame.textures[2] : null,
      tBounce: this.diffuse?.texture ?? null,
      uDivider: 0.5,
      tDeveloped: this.developed.texture,
      tVelocity: motion ? this.frame.textures[surfaces] : null,
      uLastVP: this.lastVP,
      tLast: null,
      tResolved: null,
      uOptics: new Vector4(),
      uMeter: new Vector4(),
      uSensor: new Vector4(),
      uFineHistory: true,
      uPhase: 0,
      uBlend: 0,
      uStill: false,
      uWind: 1,
      uReproject: this.reproject,
      uSubpixel: this.subpixel,
      tMirror: this.mirrors[0].texture,
      tPool: this.mirrors[1].texture,
      uLightMatrix: this.matrices.sun,
      uTorchMatrix: this.matrices.torch,
      uCamera: this.matrices.cam,
      uMirror: this.mirrorVP[0],
      uPool: this.mirrorVP[1],
      uLens: this.lens,
      uNearFar: this.nearFar,
      uPlanes: new Vector2(config.mirrors[0] ?? 1e12, config.mirrors[1] ?? 1e12),
      uFronts: this.water.fronts,
      uHeights: this.water.heights,
      uImpacts: 0,
      uGrid: vec(grid.origin),
      uGridSize: vec(grid.size),
      uCell: grid.spacing,
      ...this.environment.uniforms,
      tShelter: null,
      tVapour: null,
      uVapourMin: new Vector3(),
      uVapourScale: new Vector3(1, 1, 1),
      uVapourTint: new Vector3(),
      uExtinction: 0,
      uRoofScale: new Vector2(1, 1),
      uWetRect: new Vector4(),
      uWetGrid: new Vector4(),
      uCover: new Vector4(),
      uCoverHeight: new Vector2(),
      uNight: 0,
      uDrift: 0,
      uGust: 0,
      uDropScale: 1,
      uLamps: 0,
      uTorch: this.torch.position,
      uAim: this.aim,
      uFlash: 0,
      uTime: 0,
      uDelta: 0,
      uSize: this.size,
      uAirSize: this.airSize,
      uGI: 1,
      uDirectional: !!config.directional,
      uDirectionGain: 1,
      uAO: 1,
      uCascade: false,
      uBloom: 1,
      uShafts: 1,
      uShadows: 1,
      uSoftness: 1,
      uAuto: 1,
      uShadowTexel: 1,
      uClip: 0,
      uRain: 1,
      uMedium: new Vector4(0, 0, 0, 0),
      uDive: new Vector3(),
      uBasinCount: 0,
      uBasin: Array.from({ length: 8 }, () => new Vector4()),
      uWaterLight: Array.from({ length: 8 }, () => new Vector4()),
      uWaterRange: Array.from({ length: 8 }, () => new Vector4()),
      uFocusGrid: Array.from({ length: 8 }, () => new Vector4()),
      uWaterMotion: Array.from({ length: 8 }, () => new Vector4()),
      uWaterFronts: Array.from({ length: 12 }, () => new Vector4()),
      uDensity: 1,
      uVignette: 1,
      uGrain: 1,
      uContrast: 1,
      uFlare: 0,
      uExposure: 1,
      uHeadroom: 1,
      uLinearStill: false,
      uLightCount: lights.length,
      uBlur: this.motion,
      uDust: 1,
      uDustBase: 0,
      uDustBox: dustVolumes.flatMap(bounds => [
        new Vector3().fromArray(bounds),
        new Vector3().fromArray(bounds, 3),
      ]),
      uSplit: 1,
      uPoints: Array.from({ length: 8 }, (_, i) =>
        lights[i] ? new Vector4(...lights[i].position, lights[i].range) : new Vector4(0, 0, 0, 0),
      ),
      uColors: Array.from({ length: 8 }, (_, i) => (lights[i] ? vec(lights[i].color) : new Vector3())),
    }
    for (const [key, value] of Object.entries(params)) this.uniforms[key] = { value }

    this.reflections = new Reflections(config.reflections ?? [], type, mobile)
    this.reflections.bind(config.reflections ?? [], this.uniforms)
    const make = (frag: string, world = false, defines: Record<string, string | number> = {}) => {
      const mat = new RawShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: world ? worldVS : screenVS,
        fragmentShader: (this.floatHDR ? linear : encoded) + frag,
        uniforms: this.uniforms,
        defines,
        depthTest: world,
        depthWrite: world,
        side: DoubleSide,
      })
      mat.forceSinglePass = true
      return mat
    }
    const surface = transport + shelterGLSL + vapourGLSL + room + caustics + worldFS
    // Let GLSL drop unused cube and vertex samplers on 16-unit devices.
    // WebGPU uses a fixed layout and counts vertex bindings separately.
    const features: Record<string, number> = {}
    if (!isWebGPU(gpu)) {
      features.ROOM_COUNT = config.reflections?.length ?? 0
      const rows = content.world.finishes?.length ?? 0
      if (!rows) features.NO_FINISHES = 1
      else if (features.ROOM_COUNT === 3 && gpu.capabilities.maxTextures === 16) {
        // Three allocates texture indices from a shared pool for both
        // stages. With three local cubes the fragment stage uses all 16.
        const count = 5 * (rows + 1)
        if (count + 64 <= gpu.capabilities.maxVertexUniforms) {
          features.FINISH_VECTORS = count
          this.uniforms.uFinishRows = { value: this.finishes.texture.image.data }
        }
      }
    }
    const m = (this.mat = {
      opaque: make(surface, true, features),
      glass: make(surface, true, { ...features, PANE: 1 }),
      cut: make(surface, true, { ...features, CUTOUT: 1 }),
      reflect: make(surface, true, { REFLECT_PASS: 1 }),
      reflectCut: make(surface, true, { REFLECT_PASS: 1, CUTOUT: 1 }),
      shadow: make(depthFS, true, { DEPTH_PASS: 1 }),
      shadowCut: make(depthFS, true, { CUTOUT: 1, DEPTH_PASS: 1 }),
      sky: make(skyFS),
      volume: make(airFS),
      glow: make(bloomFS),
      hybrid: make(hybridFS),
      halo: make(haloFS),
      adapt: make(opticsGLSL + adaptFS),
      negative: make(opticsGLSL + negativeFS),
      bokeh: make(opticsGLSL + bokehFS),
      out: make(opticsGLSL + vapourGLSL + caustics + finishFS),
      accumulate: make(historyFS),
      display: make(grain + displayFS),
    })
    for (const [name, material] of Object.entries(m)) material.name = name
    m.shadow.colorWrite = m.shadowCut.colorWrite = false
    m.glass.transparent = true
    m.glass.depthWrite = false
    if (content.world.finishes?.length && content.pieces.some(p => p.part.kind === Kind.glass)) {
      this.glassPass = new GlassPass(this.frame, m.glass, content.pieces)
      this.uniforms.tGlassColor.value = this.glassPass.color
      this.uniforms.tGlassDepth.value = this.glassPass.depth
    }
    this.actors = new ActorLayer(content.pieces, (kind, pass) => this.material(kind, pass))
    this.clothPass = new ClothPass(this.uniforms, m)
    this.moving.add(this.actors.root, this.clothPass.root)
    this.scene.add(this.moving, this.architecture)
    this.staticPieces = content.pieces.filter(piece => !piece.part.model)
    const capacity = new Map<number, number>()
    for (const { part } of this.staticPieces) capacity.set(part.kind, (capacity.get(part.kind) ?? 0) + 1)
    for (const [kind, count] of capacity) {
      const first = this.staticPieces.find(p => p.part.kind === kind)!
      const batch = new StaticBatch(first.geometry, this.material(kind, 'full'), kind, count)
      this.architecture.add(batch)
      this.batches[kind] = batch
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
    const seeds = new BufferGeometry(),
      rng = random(41719)
    seeds.setAttribute(
      'position',
      new Float32BufferAttribute(
        Float32Array.from(
          { length: (motesPerField.normal[0] + (dustVolumes.length ? motesPerField.normal[1] : 0)) * 3 },
          () => rng(),
        ),
        3,
      ),
    )
    const scattering = new RawShaderMaterial({
      name: 'motes',
      glslVersion: GLSL3,
      vertexShader: '#define PROBES_ONLY\n' + transport + motesVS,
      defines: { DUST_VOLUMES: dustVolumes.length },
      fragmentShader: (this.floatHDR ? linear : encoded) + motesFS,
      uniforms: this.uniforms,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    })
    // The optional receiver and diagnostic are mutually exclusive. Share
    // one RGBA8 attachment, leaving old scenes on the single-target path.
    if (inspectable) m.display.defines.INSPECT = 1
    if (inspectable || this.hybrid)
      for (const mat of [m.opaque, m.glass, m.cut, m.sky, scattering]) {
        mat.defines.INSPECT = 1
      }
    this.motes = new Points(seeds, scattering)
    this.motes.frustumCulled = false
    this.dust.add(this.motes)
    this.fs = new Mesh(geometry, m.sky)
    this.fs.frustumCulled = false
    this.screen.add(this.fs)
    this.setQuality(quality)
    canvas.addEventListener('webglcontextrestored', this.invalidate)
  }
  private disposed = false
  get sky() {
    return this.environment.clock.sky
  }
  /** An instant cut retains the original one-bake behavior. Timed requests
   * resolve when the blend is staged. A superseded request resolves false. */
  async setSky(id: string, seconds = 0): Promise<boolean> {
    const ok = await this.environment.setSky(id, seconds)
    if (ok && !seconds) this.invalidate()
    return ok
  }
  /** Seek to a local hour and stop any automatic cycle. */
  async setTime(hour: number, seconds = 0) {
    const ok = await this.environment.setTime(hour, seconds)
    if (ok && !seconds) this.invalidate()
    return ok
  }
  /** Seconds per full revolution, or zero to hold at the current time. */
  setDayCycle(seconds: number) {
    return this.environment.setDayCycle(seconds)
  }
  async setWeather(preset: Weather, seconds = 3.5) {
    const ok = await this.environment.setWeather(preset, seconds)
    if (ok && !seconds) this.invalidate()
    return ok
  }
  private lastRevision = -1
  private readonly solarDirection = new Vector3()
  private readonly solarTarget = new Vector3()
  private readonly supportPoint = new Vector3()
  private lightMoving = false
  private refreshAt = 0
  private torchEmpty = true
  private skyStep = false
  private placeSun() {
    const c = this.environment.clock,
      cam = this.sun,
      u = this.uniforms
    this.solarDirection.copy(u.uSun.value)
    this.solarTarget.fromArray(c.center)
    cam.position.copy(this.solarTarget).addScaledVector(this.solarDirection, 52)
    cam.lookAt(this.solarTarget)
    cam.updateMatrixWorld()
    let width = c.width,
      height = c.height
    // Interpolating two shadow rectangles can crop a corner half way
    // around a turn. Fit the union of playable rooms in the new light frame.
    for (const space of this.content.world.config.visibility?.spaces ?? []) {
      for (const box of space.bounds)
        for (let k = 0; k < 8; k++) {
          const p = this.supportPoint
            .set(box[k & 1 ? 3 : 0], box[k & 2 ? 4 : 1], box[k & 4 ? 5 : 2])
            .applyMatrix4(cam.matrixWorldInverse)
          width = Math.max(width, 2 * Math.abs(p.x) + 0.26)
          height = Math.max(height, 2 * Math.abs(p.y) + 0.26)
        }
    }
    u.uShadowExtent.value.set(width, height, cam.far - cam.near)
    cam.left = -width / 2
    cam.right = width / 2
    cam.bottom = -height / 2
    cam.top = height / 2
    cam.updateProjectionMatrix()
    this.shadowDirty = true
  }
  private atmosphere(time: number, dt: number) {
    const env = this.environment,
      c = env.clock,
      w = env.weather,
      u = this.uniforms
    // Compare with the last rendered intensity, including a player
    // disabling flashes while lightning is already visible.
    const before = env.uniforms.uBolt.w
    const changed = env.advance(dt)
    const revision = this.lastRevision !== env.revision
    this.lastRevision = env.revision
    u.tMap.value = env.lighting.lightmap
    u.tProbes.value = env.lighting.probes
    u.uNight.value = c.night
    u.uLamps.value = c.lamps
    u.uDrift.value = w.drift
    u.uGust.value = w.wind
    const cover = env.shelter
    if (cover) {
      u.tShelter.value = cover.texture
      u.uCover.value = cover.bounds
      u.uCoverHeight.value = cover.range
    }
    // A slowly advancing clock can reuse a shadow until the source has
    // moved a fraction of a texel. Fast fades update every frame.
    const delta = this.solarDirection.distanceToSquared(u.uSun.value)
    const moving = c.transitioning || c.daySeconds > 0 || w.transitioning
    const stop = this.lightMoving && !moving
    if (this.shadowDirty || delta > (this.compactAA ? 5e-7 : 8e-8) || (changed && !moving) || stop || revision) {
      this.placeSun()
    }
    const flashEnd = before > 0 && !w.flash
    if (revision || stop || flashEnd || Math.abs(w.flash - before) > 0.02 || (moving && delta > 0.00005))
      this.mirrorDirty = true
    // Do not put an instantaneous lightning flash into a persistent cube.
    // While moving, refresh one room at a time instead of eighteen faces.
    this.skyStep = !!this.content.world.config.reflections?.length && moving && time >= this.refreshAt && !w.flash
    if (this.skyStep) this.refreshAt = time + (this.compactAA ? 0.19 : 0.096)
    if (stop) {
      this.reflections.invalidate()
      this.recaptureAt = time
    }
    this.lightMoving = moving
    return Math.abs(before - w.flash)
  }
  /** Replace one unshadowed local emitter in linear units. Set a slot to
   * null to disable it without recompiling any material. */
  setLight(index: number, light: Light | null) {
    if (!Number.isInteger(index) || index < 0 || index >= 8) throw Error('Use a light slot from 0 to 7')
    const point: Vector4 = this.uniforms.uPoints.value[index]
    const color: Vector3 = this.uniforms.uColors.value[index]
    if (light) {
      point.set(...light.position, light.range)
      color.fromArray(light.color)
    } else {
      point.set(0, 0, 0, 0)
      color.setScalar(0)
    }
    const count = this.uniforms.uLightCount
    if (light) count.value = Math.max(count.value, index + 1)
    else while (count.value && this.uniforms.uPoints.value[count.value - 1].w === 0) count.value--
  }
  get resolution() {
    return [this.size.x, this.size.y]
  }
  get stats() {
    const { calls, triangles } = this.gpu.info.render
    return { calls, triangles, resolution: this.resolution, quality: this.quality, hdr: this.floatHDR }
  }
  resetHistory = () => {
    this.samples = 0
    this.history = false
    this.mirrorDirty = true
  }
  invalidate = () => {
    this.wetAtlas?.refresh()
    this.shadowDirty = true
    this.actorsDirty = true
    this.reflections.invalidate()
    this.resetHistory()
    this.lastTorch.invalidate()
    this.torchEmpty = true
  }
  setQuality(quality: Quality) {
    this.quality = quality
    const p = profiles[quality],
      max = this.gpu.capabilities.maxTextureSize
    const shadow = Math.min(max, p.shadow, this.mobile ? 3072 : Infinity)
    this.shadow.setSize(shadow, shadow)
    this.flashlight.setSize(p.torch, p.torch)
    this.uniforms.uShadowTexel.value = 1 / shadow
    for (const mat of [this.mat.opaque, this.mat.cut, this.mat.glass]) {
      if (quality === 'compact') delete mat.defines.SOLAR_TAPS
      else mat.defines.SOLAR_TAPS = quality === 'balanced' ? 8 : quality === 'high' ? 12 : 18
      mat.needsUpdate = true
    }
    this.clothPass.updateQuality()
    this.mat.hybrid.defines.SSR_STEPS = quality === 'ultra' ? 32 : quality === 'high' ? 25 : 19
    this.mat.hybrid.needsUpdate = true
    this.mat.volume.defines = {
      STEPS: p.steps,
      AO_TAPS: p.ao,
      TORCH_SAMPLES: quality === 'compact' ? 5 : quality === 'balanced' ? 7 : 10,
    }
    this.mat.volume.needsUpdate = true
    this.mat.bokeh.defines.PUPIL_TAPS =
      quality === 'compact' ? 16 : quality === 'balanced' ? 24 : quality === 'high' ? 36 : 52
    this.mat.bokeh.needsUpdate = true
    const [base, extra] = quality === 'compact' ? motesPerField.compact : motesPerField.normal
    const indoor = this.content.world.config.dustVolumes?.length ? extra : 0
    this.uniforms.uDustBase.value = base
    this.motes.geometry.setDrawRange(0, base + indoor)
    this.compactAA = quality === 'compact'
    this.mat.out.defines = this.compactAA ? { MOBILE_AA: 1 } : {}
    if (this.inspectable) this.mat.out.defines.INSPECT = 1
    this.mat.out.defines.MIST_STEPS = this.compactAA ? 8 : quality === 'ultra' ? 28 : 16
    this.mat.out.needsUpdate = true
    this.invalidate()
    this.resize()
  }
  resize(w = this.gpu.domElement.clientWidth, h = this.gpu.domElement.clientHeight) {
    if (!w || !h) return
    const prof = profiles[this.quality]
    const budget = this.mobile ? Math.min(prof.pixels, 1920000) : prof.pixels
    const scale =
      Math.min(
        devicePixelRatio,
        Math.sqrt(budget / (w * h)),
        this.gpu.capabilities.maxTextureSize / Math.max(w, h),
      ) * this.scale
    const [x, y] = rect(w, h, scale)
    this.gpu.setSize(x, y, false)
    this.gpu.getDrawingBufferSize(this.drawing)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.resizePasses(this.drawing.x, this.drawing.y)
  }
  private resizePasses(x: number, y: number) {
    this.size.set(x, y)
    const prof = profiles[this.quality]
    this.frame.setSize(x, y)
    this.hybrid?.setSize(this.compactAA ? 1 : x, this.compactAA ? 1 : y)
    this.diffuse?.setSize(this.compactAA ? 1 : Math.ceil(x / 2), this.compactAA ? 1 : Math.ceil(y / 2))
    this.samples = 0
    this.developed.setSize(this.compactAA ? 1 : x, this.compactAA ? 1 : y)
    for (const target of this.historyTargets) target.setSize(x, y)
    this.volume.setSize(...rect(x, y, prof.air))
    this.airSize.set(this.volume.width, this.volume.height)
    this.mirrorScales.fill(1)
    for (let i = 0; i < this.mirrors.length; i++)
      this.mirrors[i].setSize(
        ...(i < this.content.world.config.mirrors.length
          ? rect(x, y, prof.reflection)
          : ([1, 1] as [number, number])),
      )
    this.bloom.setSize(...rect(x, y, 0.25))
    this.halo.setSize(this.bloom.width, this.bloom.height)
    this.mirrorDirty = true
  }
  private drawScreen(material: RawShaderMaterial, dest: WebGLRenderTarget | null) {
    this.gpu.setRenderTarget(dest)
    this.fs.material = material
    this.fs.material.uniformsNeedUpdate = true
    this.gpu.render(this.screen, this.ortho)
  }
  private material(kind: number, pass: Pass) {
    const cut = kind === Kind.cutout || kind === Kind.decal
    const m = this.mat
    return pass === 'full'
      ? cut
        ? m.cut
        : kind === Kind.glass
          ? m.glass
          : m.opaque
      : pass === 'mirror'
        ? cut
          ? m.reflectCut
          : m.reflect
        : cut
          ? m.shadowCut
          : m.shadow
  }
  private visibility(pass: Pass, camera: Camera, eye = this.camera.position, window?: Matrix4) {
    this.actors.prepare(pass)
    this.clothPass.prepare(pass)
    const threshold =
      pass === 'full' ? profiles[this.quality].detail : pass === 'torch' ? 14 : pass === 'sun' ? 100 : 0
    const cull = pass === 'full' ? this.primary : this.secondary
    if (pass !== 'full') {
      const plane = camera === this.mirrorCamera ? this.uniforms.uClip.value : undefined
      cull.update(camera, eye, pass === 'sun', window, plane)
    }
    const parts = this.staticPieces
    const detailRange = this.quality === 'compact' ? 12 : this.quality === 'balanced' ? 18 : Infinity
    const farRange = detailRange * Math.min(4, Math.max(1, this.camera.projectionMatrix.elements[5] / 1.54))
    for (const batch of this.batches) if (batch) batch.begin(this.material(batch.renderOrder, pass))
    for (let i = 0; i < parts.length; i++) {
      const { geometry, part } = parts[i]
      const { detail, kind, spaces } = part
      const relevant = pass === 'full' || (kind !== Kind.glass && (kind !== Kind.decal || pass === 'mirror'))
      const bounds = geometry.boundingBox!
      if (!relevant || !cull.visible(spaces, bounds)) continue
      if (camera === this.mirrorCamera && bounds.max.y < this.uniforms.uClip.value - 0.06) continue
      const range = bounds.distanceToPoint(eye)
      if (detail && (threshold <= 0 || range >= threshold / detail)) continue
      const coarse = pass === 'mirror' || (pass !== 'sun' && range >= farRange)
      const start = coarse ? part.reducedStart : part.start,
        length = coarse ? part.reducedLength : part.length
      this.batches[kind].append(start, length)
    }
  }
  private depth(camera: Camera, target: WebGLRenderTarget, matrix: Matrix4, pass: 'sun' | 'torch') {
    camera.updateMatrixWorld()
    matrix.multiplyMatrices(bias, camera.projectionMatrix).multiply(camera.matrixWorldInverse)
    this.visibility(pass, camera)
    this.gpu.setRenderTarget(target)
    this.gpu.clear()
    const { shadow, shadowCut } = this.mat
    shadow.colorWrite = shadowCut.colorWrite = pass === 'sun' && this.quality !== 'compact'
    this.gpu.render(this.scene, camera)
    shadow.colorWrite = shadowCut.colorWrite = false
  }
  private capture = (cam: PerspectiveCamera) => {
    const u = this.uniforms
    this.matrices.cam.copy(cam.matrixWorld)
    this.lens.set(1, 1)
    u.uClip.value = -1e6
    u.uDynamic.value = 0
    this.fs.material = this.mat.sky
    this.mat.sky.uniformsNeedUpdate = true
    this.gpu.render(this.screen, this.ortho)
    this.visibility('mirror', cam, cam.position)
    this.actors.root.visible = false
    this.clothPass.root.visible = false
    this.gpu.render(this.scene, cam)
  }
  private dynamicShadows(movedSun: boolean, dt: number) {
    const { actors, uniforms: u, movingSun: cam, movingShadow: target, gpu } = this
    // Actor bounds must reflect this frame's transforms before the
    // contact solver reads them, including nested and hidden actors.
    const actorChanges = actors.sync()
    this.cloth.advance(dt)
    const changes = actorChanges | this.clothPass.sync(this.cloth.sheets)
    const casters = this.movingBounds.copy(actors.casters).union(this.clothPass.casters)
    if (changes & 4) this.mirrorDirty = true
    if (!this.actorsDirty && !(changes & 2) && (!movedSun || casters.isEmpty())) return
    if (this.actorsDirty || changes & 2) this.lastTorch.invalidate()
    this.actorsDirty = false
    this.mirrorDirty = true
    if (casters.isEmpty()) {
      u.uDynamic.value = 0
      u.tDynamic.value = this.shadow.depthTexture
      return
    }
    const size = profiles[this.quality].torch
    target.setSize(size, size)
    const radius = Math.max(0.15, casters.getSize(this.temp).length() * 0.508)
    const center = casters.getCenter(this.temp)
    cam.left = cam.bottom = -radius
    cam.right = cam.top = radius
    cam.near = 0.04
    cam.far = radius * 2 + this.camera.far
    cam.position.copy(center).addScaledVector(u.uSun.value, radius + 0.12)
    cam.lookAt(center)
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
    this.movingMatrix.multiplyMatrices(bias, cam.projectionMatrix).multiply(cam.matrixWorldInverse)
    actors.prepare('dynamic')
    this.clothPass.prepare('dynamic')
    gpu.setRenderTarget(target)
    gpu.clear()
    gpu.render(this.moving, cam)
    u.tDynamic.value = target.depthTexture
    u.uDynamic.value = (radius * 2) / size
  }
  private reflect(i: number, height: number, time: number, defer: boolean) {
    const cam = this.camera,
      mirror = this.mirrorCamera,
      target = this.mirrors[i],
      view = this.cachedViews[i]
    const focal = target.height * cam.projectionMatrix.elements[5] * 0.5
    const distance = cam.position.y - height
    // Cached VP projects water back into the previous view. Ripples are
    // evaluated in the main shader even when a reflection is reused.
    // Avoid alternating stale images across cuts and rapid turns.
    if (!this.mirrorDirty) {
      if (defer && view.reusable(cam, focal, distance, 18)) return
      const fresh = this.lightMoving
        ? time >= view.time && time - view.time < (this.compactAA ? 0.1 : 0.045)
        : this.look.wind === 0 || (time >= view.time && time - view.time < 0.18)
      if (fresh && view.reusable(cam, focal, distance, this.quality === 'compact' ? 0.72 : 0.36)) return
    }
    view.save(cam, time)
    mirror.copy(cam, false)
    mirror.position.y = height * 2 - cam.position.y
    const direction = cam.getWorldDirection(this.temp)
    direction.y *= -1
    mirror.up.set(0, 1, 0).applyQuaternion(cam.quaternion)
    mirror.up.y *= -1
    mirror.lookAt(direction.add(mirror.position))
    mirror.updateMatrixWorld()
    this.mirrorVP[i].multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse)
    this.matrices.cam.copy(mirror.matrixWorld)
    // Thin simulated puddles can sit a few millimetres above an ordinary
    // floor. Cancel the mirror shader's 25 mm tolerance on these planes.
    this.uniforms.uClip.value = height + ((this.waterPass?.planes ?? 0) & (1 << i) ? 0.025 : 0)
    const window = this.mirrorWindow
    window.reset()
    for (const receiver of this.primary.visibleReceivers) {
      if (receiver.plane === i) window.add(receiver.box, this.mirrorVP[i])
    }
    if (this.hybrid && !this.uniforms.uStill.value) {
      const current = this.mirrorScales[i]
      const scale = Math.min(this.compactAA ? 1 : 1.16, window.scale(current))
      if (scale !== current) {
        this.mirrorScales[i] = scale
        target.setSize(...rect(this.size.x, this.size.y, profiles[this.quality].reflection * scale))
      }
    }
    target.scissorTest = window.fit(target.width, target.height)
    target.scissor.copy(window.scissor)
    this.gpu.setRenderTarget(target)
    this.gpu.clear()
    this.drawScreen(this.mat.sky, target)
    this.visibility('mirror', mirror, cam.position, target.scissorTest ? window.crop : undefined)
    this.gpu.render(this.scene, mirror)
    this.waterPass?.reflect(this.gpu, mirror)
  }
  /** Photograph the current pose at a resolution independent of the display.
   * Finish submitting all samples at one simulation instant, then let the GPU
   * transfer the picture while play resumes. No change to the canvas or FOV. */
  async renderStill(options: StillOptions = {}) {
    return this.photograph(options, false, readStill)
  }
  /** An HDR monitor is not required for floating-point capture. */
  get canRenderEXR() {
    return isWebGPU(this.gpu) || (this.floatHDR && this.gpu.extensions.has('EXT_color_buffer_float'))
  }
  /** A scene-linear OpenEXR with the same pose and sample settings as a still. */
  async renderEXR(options: StillOptions = {}) {
    if (!this.canRenderEXR) throw Error('OpenEXR capture requires WebGPU or floating-point WebGL 2')
    return this.photograph(options, true, readEXR)
  }
  private photograph<T>(
    { maxSide, samples = 4 }: StillOptions,
    linear: boolean,
    read: (gpu: DrawDevice, frame: WebGLRenderTarget) => Promise<T>,
  ) {
    if (this.disposed || this.lost) throw Error('Renderer unavailable')
    if (![1, 4, 8].includes(samples)) throw Error('A still needs one, four or eight samples')
    const { gpu, camera, uniforms } = this
    const small = this.mobile || this.compactAA
    const [w, h] = printSize(camera.aspect, small, gpu.capabilities.maxTextureSize, maxSide)
    // WebGPU already has two half-float histories. WebGL 2 needs
    // readable floating-point targets only for this exposure.
    const reuse = linear && isWebGPU(gpu)
    const targets = reuse
      ? this.historyTargets
      : Array.from(
          { length: linear && samples > 1 ? 2 : 1 },
          () =>
            new WebGLRenderTarget(w, h, {
              depthBuffer: false,
              type: linear ? FloatType : UnsignedByteType,
              magFilter: NearestFilter,
              minFilter: NearestFilter,
            }),
        )
    const { x, y } = this.size
    const motion = this.motion.clone()
    const prior = this.index
    const p = camera.projectionMatrix.elements,
      ox = p[8],
      oy = p[9]
    try {
      this.motion.set(0, 0)
      this.resizePasses(w, h)
      for (let sample = 0; sample < samples; sample++) {
        const dest = targets[sample % targets.length]
        const previous = linear && sample ? targets[1 - (sample % 2)] : undefined
        this.render(uniforms.uTime.value, 0, { sample, samples, dest, linear, previous })
      }
      return read(gpu, targets[(samples - 1) % targets.length])
    } finally {
      p[8] = ox
      p[9] = oy
      this.motion.copy(motion)
      this.index = prior
      gpu.setRenderTarget(null)
      if (!reuse) for (const target of targets) target.dispose()
      if (linear) uniforms.tLast.value = null
      this.resizePasses(x, y)
    }
  }
  draw(time: number, dt: number) {
    this.render(time, dt)
  }
  private render(
    time: number,
    dt: number,
    still?: {
      sample: number
      samples: number
      dest: WebGLRenderTarget
      linear: boolean
      previous?: WebGLRenderTarget
    },
  ) {
    const { gpu, camera: cam, uniforms: u, look } = this
    gpu.info.reset()
    cam.updateMatrixWorld()
    this.lens.set(1 / cam.projectionMatrix.elements[0], 1 / cam.projectionMatrix.elements[5])
    this.nearFar.set(cam.near, cam.far)
    u.uTime.value = time
    u.uDelta.value = dt
    this.optics.parameters(u.uOptics.value, Math.max(this.size.x, this.size.y))
    if (this.lastAperture !== this.optics.fStop) {
      this.samples = 0
      this.lastAperture = this.optics.fStop
      if (!this.lastAperture) {
        this.negative.setSize(1, 1)
        this.bokeh.setSize(1, 1)
        u.tBokeh.value = null
      }
    }
    u.uStill.value = !!still
    u.uLinearStill.value = !!still?.linear
    // The photo archive and canvas readback are standard-range sRGB.
    u.uHeadroom.value = !still && this.output === 'hdr' ? this.headroom : 1
    const flashDelta = this.atmosphere(time, dt)
    const weather = this.environment.weather
    this.water.rainWetness = weather.wetness
    const lightChange = Math.abs(u.uFlash.value - this.flash) + flashDelta
    u.uFlash.value = this.flash
    this.vapour?.advance(dt)
    u.uExtinction.value = this.vapour?.extinction ?? 0
    this.water.advance(dt, weather.rain)
    // Static room captures should never freeze a frame of moving light.
    // WaterPass fills these again for the live views after capture.
    u.uMedium.value.w = u.uBasinCount.value = 0
    const sheet = this.water.floor,
      cover = this.environment.shelter
    if (this.wetAtlas && (sheet !== this.wetAtlas.field || cover !== this.wetAtlas.shelter)) {
      this.wetAtlas.dispose()
      this.wetAtlas = undefined
      u.uRoofScale.value = new Vector2(1, 1)
      u.uWetGrid.value = new Vector4()
      u.tShelter.value = cover?.texture ?? null
    }
    if (sheet) {
      this.wetAtlas ??= new WetAtlas(sheet, cover)
      this.wetAtlas.update(gpu)
      u.uWetGrid.value = sheet.grid
      u.uWetRect.value = sheet.rect
      u.tShelter.value = this.wetAtlas.texture
      u.uRoofScale.value = this.wetAtlas.scale
    }
    u.uImpacts.value = this.water.count
    const bounce = this.diffuse ? this.screenBounce * clamp(look.gi) : 0
    const divider = still?.linear ? 0 : this.divider
    const trace =
      this.hybrid &&
      !this.compactAA &&
      (this.reflectionMix > 0 || bounce > 0) &&
      (!this.inspectable || divider <= 0)
    u.uScreenBounce.value = bounce
    u.uChannel.value = trace ? -1 : channels[this.channel]
    u.uHybrid.value = clamp(this.reflectionMix, 0, 1)
    u.tScene.value = this.frame.texture
    u.uDivider.value = divider
    this.sensor.parameters(u.uMeter.value, u.uSensor.value)
    u.uFineHistory.value = this.temporalDetail
    u.uExposure.value = look.exposure * this.sensor.gain(this.optics.fStop)
    u.uAuto.value = look.autoExposure
    // Planar reflections react immediately. Debounce the six-sided room
    // captures while a lighting control is being dragged. These settings
    // never require another pass over static sunlight casters.
    if (u.uGI.value !== look.gi || u.uShadows.value !== look.shadow) {
      this.mirrorDirty = true
      this.samples = 0
      this.reflections.invalidate()
      this.recaptureAt = time + 0.12
    }
    u.uGI.value = look.gi
    u.uDirectionGain.value = clamp(this.directionality, 0, 2)
    u.uAO.value = look.ao
    u.uShafts.value = look.shafts
    u.uDensity.value = look.density * (1 + 0.48 * weather.clouds + 1.07 * weather.rain)
    u.uBloom.value = look.bloom
    u.uGrain.value = look.grain
    u.uVignette.value = look.vignette
    u.uContrast.value = look.contrast
    u.uRain.value = look.water
    u.uShadows.value = look.shadow
    u.uSoftness.value = look.softness
    u.uDust.value = look.dust * (1 - 0.38 * weather.rain)
    u.uSplit.value = look.split
    if ((u.uWind.value === 0) !== (look.wind === 0)) this.mirrorDirty = true
    u.uWind.value = look.wind * (1 + weather.clouds * weather.wind * 0.42)
    cam.getWorldDirection(this.aim)
    u.uFlare.value =
      this.aim.dot(u.uSun.value) > 0.18 ? look.flare * (1 - weather.clouds) * (1 - this.environment.clock.night) : 0
    const movedSun = this.shadowDirty
    if (this.torchEmpty) {
      // WebGL validates all active shadow samplers even when a light is off.
      gpu.setRenderTarget(this.flashlight)
      gpu.clear()
      this.torchEmpty = false
    }
    if (this.shadowDirty) this.depth(this.sun, this.shadow, this.matrices.sun, 'sun')
    if (this.shadowDirty || this.skyStep || (this.recaptureAt > 0 && time >= this.recaptureAt)) {
      if (weather.flash) {
        // A control can finish during a flash. Keep the prior room until
        // the transient light has faded, even with camera motion disabled.
        this.recaptureAt = time + 0.1
      } else {
        const dynamic = u.uDynamic.value
        this.reflections.update(gpu, this.capture, this.skyStep)
        u.uDynamic.value = dynamic
        this.lens.set(1 / cam.projectionMatrix.elements[0], 1 / cam.projectionMatrix.elements[5])
        this.recaptureAt = 0
      }
      this.shadowDirty = false
    }
    this.dynamicShadows(movedSun, dt)
    const torchFocal = this.flashlight.height * this.torch.projectionMatrix.elements[5] * 0.5
    if (this.flash > 0.001 && !this.lastTorch.reusable(cam, torchFocal, 0.75, 0.32)) {
      this.torch.position.set(0.085, -0.075, 0.01).applyQuaternion(cam.quaternion).add(cam.position)
      this.torch.quaternion.copy(cam.quaternion)
      this.depth(this.torch, this.flashlight, this.matrices.torch, 'torch')
      this.lastTorch.save(cam, time)
    }
    this.primary.update(cam, cam.position)
    let heights = this.content.world.config.mirrors
    if (this.water.surfaces.size) {
      this.waterPass ??= new WaterPass(
        u,
        this.floatHDR ? linear : encoded,
        this.inspectable || !!this.hybrid,
        heights,
        this.frame,
      )
      this.waterPass.prepare(this.water, this.primary, cam, this.actors)
      this.waterPass.project(
        gpu,
        this.compactAA ? 0 : this.quality === 'ultra' ? 62 : this.quality === 'high' ? 43 : 30,
      )
      if (this.waterPass.showDrops) this.mirrorDirty = true
      heights = this.waterPass.heights
    } else if (this.waterPass) {
      this.waterPass.dispose()
      this.waterPass = undefined
    }
    let visiblePlanes = look.water > 0 ? this.primary.planes : 0
    for (let i = 0; i < heights.length; i++) {
      if (u.uPlanes.value.getComponent(i) !== heights[i]) {
        this.cachedViews[i].invalidate()
        u.uPlanes.value.setComponent(i, heights[i])
      }
      if (cam.position.y < heights[i] + 0.02) visiblePlanes &= ~(1 << i)
      if (!(visiblePlanes & (1 << i)) || this.primary.newReceivers & (1 << i)) this.cachedViews[i].invalidate()
    }
    const alternating = this.quality === 'compact' && heights.length === 2 && (visiblePlanes & 3) === 3
    for (let i = 0; i < heights.length; i++) {
      if (visiblePlanes & (1 << i)) this.reflect(i, heights[i], time, alternating && (this.index & 1) !== i)
    }
    this.mirrorDirty = false
    this.matrices.cam.copy(cam.matrixWorld)
    gpu.setRenderTarget(this.frame)
    gpu.clear()
    this.drawScreen(this.mat.sky, this.frame)
    this.visibility('full', cam)
    const p = cam.projectionMatrix.elements,
      ox = p[8],
      oy = p[9]
    // Estimate projected travel in pixels at five metres. Pull jitter toward
    // the pixel centre while moving, including when zooming a stationary camera.
    let stillness = 1
    const phase = still?.sample ?? this.index
    const extended = isWebGPU(gpu) && !this.compactAA && this.temporalDetail && !still
    const pattern = extended ? temporalSamples : subpixels
    const offset = pattern[phase % pattern.length]
    const focal = 0.5 * p[5] * this.size.y
    const movement = this.priorEye.distanceTo(cam.position) / 5 + this.priorRotation.angleTo(cam.quaternion)
    const speed = focal * movement + Math.abs(focal - this.priorFocal)
    this.priorEye.copy(cam.position)
    this.priorRotation.copy(cam.quaternion)
    this.priorFocal = focal
    if (this.samples > 0) stillness = 1 / (1 + speed * speed * 0.67)
    const bias = this.compactAA ? 0.039 : 0.147
    const gain = still?.samples === 1 ? 0 : bias + (1 - bias) * stillness
    this.subpixel.set((gain * offset[0]) / this.size.x, (gain * offset[1]) / this.size.y)
    p[8] += this.subpixel.x * 2
    p[9] += this.subpixel.y * 2
    u.uPhase.value = (phase * 0.61803398875) % 1
    if (this.waterPass?.needsBackdrop) {
      // Draw the opaque room once. Save its colour and depth before
      // moving actors can hide it, keeping panes in the transparent pass.
      const panes = this.batches[Kind.glass]
      const glazed = panes?.visible
      if (panes) panes.visible = false
      // Only the cooked room belongs in this extra capture. Custom
      // objects attached to the scene still draw once with the actors.
      gpu.render(this.architecture, cam)
      this.waterPass.backdrop(gpu, this.frame)
      for (const batch of this.batches) if (batch) batch.visible = false
      if (panes) panes.visible = glazed
    }
    if (this.glassPass) this.glassPass.draw(gpu, this.scene, cam, this.frame, this.waterPass)
    else {
      gpu.render(this.scene, cam)
      this.waterPass?.drawSurface(gpu, cam, this.frame)
    }
    this.waterPass?.drawSpray(gpu, cam, this.frame)
    if (this.clothPass.sheer.children.length) gpu.render(this.clothPass.sheer, cam)
    u.uCascade.value = this.waterPass?.hasCascade ?? false
    if (look.dust > 0) gpu.render(this.dust, cam)
    if (weather.rain > 0.002) {
      this.rain ??= new RainField(
        this.uniforms,
        this.floatHDR ? linear : encoded,
        this.inspectable || !!this.hybrid,
      )
      this.rain.draw(gpu, cam, this.compactAA, weather.rain)
    }
    p[8] = ox
    p[9] = oy
    if (trace && this.hybrid) {
      if (bounce > 0 && this.diffuse && isWebGPU(gpu)) {
        gpu.indirect(
          this.frame,
          this.diffuse,
          cam,
          this.subpixel,
          u.uPhase.value,
          this.quality === 'ultra' ? 32 : this.quality === 'high' ? 20 : 12,
        )
      }
      this.drawScreen(this.mat.hybrid, this.hybrid)
      u.tScene.value = this.hybrid.texture
    }
    this.drawScreen(this.mat.volume, this.volume)
    this.drawScreen(this.mat.glow, this.bloom)
    this.drawScreen(this.mat.halo, this.halo)
    // Keep the eye adaptation and solar visibility of the displayed view
    // fixed throughout a still exposure. The scene itself is resampled.
    if (!still || !this.history) {
      const current = this.exposure[this.index % 2],
        previous = this.exposure[1 - (this.index % 2)]
      u.tPrev.value = previous.texture
      if (!this.history) {
        gpu.setRenderTarget(previous)
        gpu.clear()
        this.history = true
      }
      this.drawScreen(this.mat.adapt, current)
      u.tExposure.value = current.texture
    }
    if (this.optics.fStop) {
      const [x, y] = rect(this.size.x, this.size.y, 0.5)
      this.negative.setSize(x, y)
      this.bokeh.setSize(x, y)
      this.drawScreen(this.mat.negative, this.negative)
      this.drawScreen(this.mat.bokeh, this.bokeh)
      u.tBokeh.value = this.bokeh.texture
    }
    if (still?.linear) {
      u.tLast.value = still.previous?.texture ?? null
      u.uBlend.value = still.sample / (still.sample + 1)
      this.drawScreen(this.mat.out, still.dest)
      if (isWebGPU(gpu)) gpu.submit()
      return
    }
    if (!this.compactAA) this.drawScreen(this.mat.out, this.developed)
    const active = this.historyTargets[this.index % 2],
      old = this.historyTargets[1 - (this.index % 2)]
    if (!this.samples) {
      gpu.setRenderTarget(old)
      gpu.clear()
    }
    this.reproject.multiplyMatrices(this.lastVP, cam.matrixWorld)
    this.lastVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
    u.tLast.value = old.texture
    u.uBlend.value = Math.min(extended ? 31 / 32 : 0.886, this.samples / (this.samples + 1))
    if (this.compactAA) u.uBlend.value = Math.min(0.87, 0.442 + stillness * 0.435, u.uBlend.value)
    // Reject history while the headlamp switches on or off.
    u.uBlend.value *= Math.max(0, 1 - 8 * lightChange)
    if (still) u.uBlend.value = still.sample / (still.sample + 1)
    this.drawScreen(this.compactAA ? this.mat.out : this.mat.accumulate, active)
    u.tResolved.value = active.texture
    if (!still || still.sample === still.samples - 1) this.drawScreen(this.mat.display, still?.dest ?? null)
    if (isWebGPU(gpu)) gpu.submit()
    this.samples++
    this.index++
  }
  dispose() {
    this.disposed = true
    this.environment.dispose()
    this.finishes.texture.dispose()
    this.glassPass?.dispose()
    this.waterPass?.dispose()
    this.hybrid?.dispose()
    this.diffuse?.dispose()
    this.vapour?.dispose()
    this.wetAtlas?.dispose()
    this.rain?.dispose()
    this.gpu.domElement.removeEventListener('webglcontextrestored', this.invalidate)
    for (const t of [
      this.shadow,
      this.movingShadow,
      this.flashlight,
      this.frame,
      this.bloom,
      this.negative,
      this.bokeh,
      this.halo,
      this.volume,
      this.developed,
      ...this.historyTargets,
      ...this.mirrors,
      ...this.exposure,
    ])
      t.dispose()
    this.actors.clear()
    this.cloth.dispose()
    this.clothPass.dispose()
    this.reflections.dispose()
    for (const m of Object.values(this.mat)) m.dispose()
    for (const piece of this.content.pieces) piece.geometry.dispose()
    this.motes.geometry.dispose()
    this.motes.material.dispose()
    this.fs.geometry.dispose()
    const {
      albedo,
      normal,
      lighting: { probes, lightmap },
      weather,
      contact,
    } = this.content
    for (const t of [albedo, normal, probes, lightmap, weather, contact]) t.dispose()
    this.gpu.dispose()
  }
}
