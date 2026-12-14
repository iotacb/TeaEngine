import {
  Box3,
  type BufferGeometry,
  ConstantAlphaFactor,
  CustomBlending,
  DataTexture,
  DepthTexture,
  DoubleSide,
  DynamicDrawUsage,
  FloatType,
  FrontSide,
  GLSL3,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  RawShaderMaterial,
  RedFormat,
  RGBAFormat,
  Scene,
  UnsignedIntType,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type IUniform,
  type PerspectiveCamera,
  type WebGLRenderer,
} from 'three'
import type { Visibility } from './visibility'
import type { WaterSurface } from './water-surface'
import { terrainGrids } from './water-terrain'
import { WaterfallGeometry, sprayGeometry } from './waterfall-geometry'
import vertex from './shaders/water.vert?raw'
import fragment from './shaders/water.frag?raw'

type Drawable = Mesh<BufferGeometry, RawShaderMaterial>
type Entry = {
  meshes: Drawable[]
  impacts: ReturnType<typeof sprayGeometry>
  contacts: ReturnType<typeof sprayGeometry>
  sprayBuffer?: InstancedInterleavedBuffer
  map: DataTexture
  wash?: DataTexture
  washRevision: number
  box: Box3
  plane: number
  visible: boolean
  revision: number
}

/** Separate from the static scene so the water never casts a solid shadow
 * or samples a mirror while it is being rendered. Allocated on first use. */
export class WaterPass {
  private readonly scene = new Scene()
  private readonly entries = new Map<WaterSurface, Entry>()
  private readonly under: WebGLRenderTarget
  private visible = false
  hasCascade = false
  planes = 0

  constructor(
    private readonly uniforms: Record<string, IUniform>,
    private readonly encoding: string,
    private readonly inspectable: boolean,
    private readonly mirrors: number[],
    frame: WebGLRenderTarget,
  ) {
    this.under = new WebGLRenderTarget(1, 1, { type: frame.texture.type })
    this.under.depthTexture = new DepthTexture(1, 1, UnsignedIntType)
  }

  private create(body: WaterSurface) {
    const map = new DataTexture(body.cells, body.columns, body.rows, RGBAFormat, FloatType)
    const wash = body.lastWash && new DataTexture(body.lastWash, body.columns, body.rows, RedFormat, FloatType)
    const plane = this.mirrors.findIndex(y => Math.abs(y - body.level) < 0.025)
    const meshes: Drawable[] = []
    const origin = new Vector3()
    const impacts = sprayGeometry()
    const contacts = sprayGeometry()
    const params: Record<string, unknown> = {
      tGrid: map,
      tUnder: this.under.texture,
      tFloor: this.under.depthTexture,
      uWaterOrigin: origin,
      uSpacing: new Vector2(body.dx, body.dz),
      uWaves: body.waves,
      uSwell: body.swell,
      uMirrorIndex: plane,
      uWaterColor: new Vector3(...body.color),
      uClarity: body.clarity,
      uWaterTime: 0,
      uWaterDepth: body.depth,
      uRings: body.rings,
      uLaunch: body.launchHeights,
      uRingCount: 0,
      uRippleSpeed: body.speed,
    }
    const make = (geometry: BufferGeometry, spray = false, rock?: { mask: DataTexture; transform: Vector3 }) => {
      const uniforms = { ...this.uniforms }
      for (const [key, value] of Object.entries(params)) uniforms[key] = { value }
      const defines: Record<string, number> = { WAVE_COUNT: body.waves.length / 4 }
      if (this.inspectable) defines.INSPECT = 1
      if (geometry instanceof WaterfallGeometry || spray) {
        defines.CASCADE = 1
        if (spray) defines.SPRAY = 1
        if (geometry === impacts) defines.IMPACT = 1
        if (geometry instanceof WaterfallGeometry)
          uniforms.uFlow = { value: new Vector2(...geometry.fall.velocity).normalize() }
        if (rock) {
          defines.ROCK_BED = 1
          uniforms.tBed = { value: rock.mask }
          uniforms.uBed = { value: rock.transform }
        }
      } else if (body.ocean) {
        defines.OCEAN = 1
        if (wash) {
          defines.SURF = 1
          uniforms.tLastWash = { value: wash }
        }
      }
      const material = new RawShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: vertex,
        fragmentShader: this.encoding + fragment,
        uniforms,
        defines,
        side: geometry instanceof WaterfallGeometry ? FrontSide : DoubleSide,
        transparent: spray || geometry instanceof WaterfallGeometry,
        depthWrite: !defines.CASCADE,
      })
      if (defines.CASCADE) {
        // Blend RGB normally. Move the stability channel towards 1/4 as
        // whitewater covers the static bed, so it sheds history and bed AO.
        material.blending = CustomBlending
        material.blendSrcAlpha = ConstantAlphaFactor
        material.blendDstAlpha = OneMinusSrcAlphaFactor
        material.blendAlpha = 0.25
      }
      material.forceSinglePass = true
      const mesh = new Mesh(geometry, material)
      mesh.renderOrder = spray ? 2 : geometry instanceof WaterfallGeometry ? 1 : 0
      mesh.frustumCulled = false
      meshes.push(mesh)
      this.scene.add(mesh)
    }
    // Outside the interactive rectangle, stretch a border of cells to the
    // far plane. It has the same wave phase and spacing at the join.
    const border = body.ocean ? 32 : 0
    make(new PlaneGeometry(1, 1, body.columns - 1 + 2 * border, body.rows - 1 + 2 * border))
    make(impacts, true)
    make(contacts, true)
    for (const fall of body.falls) {
      const volume = new WaterfallGeometry(fall)
      const grid = fall.bed && terrainGrids.get(fall.bed)
      let rock
      if (grid) {
        const { heights, nx, nz, x0, z0, spacing } = grid
        const mask = new DataTexture(heights, nx, nz, RedFormat, FloatType)
        mask.needsUpdate = true
        rock = { mask, transform: new Vector3(x0, z0, 1 / spacing) }
      }
      make(volume, false, rock)
      make(volume.spray, true, rock)
    }
    const entry: Entry = {
      meshes,
      impacts,
      contacts,
      map,
      wash,
      plane,
      box: new Box3(),
      visible: false,
      revision: -1,
      washRevision: -1,
    }
    this.entries.set(body, entry)
    return entry
  }

  prepare(bodies: ReadonlySet<WaterSurface>, view: Visibility, far: number) {
    for (const body of this.entries.keys()) if (!bodies.has(body)) this.remove(body)
    this.visible = false
    this.hasCascade = false
    this.planes = 0
    for (const body of bodies) {
      const entry = this.entries.get(body) ?? this.create(body)
      const { box, plane, meshes } = entry
      const { minX, minZ, level } = body
      const margin = body.swell + Math.min(body.depth, 0.65)
      const extra = body.ocean ? far * 2 : 0
      box.min.set(minX - extra, level - margin, minZ - extra)
      box.max.set(minX + body.width + extra, level + margin, minZ + body.length + extra)
      for (const { bounds } of body.falls) {
        for (let i = 0; i < 3; i++) {
          box.min.setComponent(i, Math.min(box.min.getComponent(i), bounds[i]))
          box.max.setComponent(i, Math.max(box.max.getComponent(i), bounds[i + 3]))
        }
      }
      const visible = view.frustum.intersectsBox(box)
      if (visible && body.falls.length) this.hasCascade = true
      if (visible && plane >= 0) {
        if (!entry.visible) view.newReceivers |= 1 << plane
        view.visibleReceivers.push(entry)
        view.planes |= 1 << plane
        this.planes |= 1 << plane
      }
      entry.visible = visible
      entry.impacts.instanceCount = body.ringCount * 80
      const { contacts } = entry
      contacts.instanceCount = body.spray?.count ?? 0
      if (visible && body.spray && contacts.instanceCount) {
        if (!entry.sprayBuffer) {
          const buffer = new InstancedInterleavedBuffer(body.spray.data, 9)
          buffer.setUsage(DynamicDrawUsage)
          contacts.setAttribute('aCenter', new InterleavedBufferAttribute(buffer, 3, 0))
          contacts.setAttribute('aMotion', new InterleavedBufferAttribute(buffer, 3, 3))
          contacts.setAttribute('aLife', new InterleavedBufferAttribute(buffer, 3, 6))
          entry.sprayBuffer = buffer
        }
        entry.sprayBuffer.clearUpdateRanges()
        entry.sprayBuffer.addUpdateRange(0, contacts.instanceCount * 9)
        entry.sprayBuffer.needsUpdate = true
      }
      for (const mesh of meshes) {
        mesh.visible =
          visible &&
          (mesh.geometry !== entry.impacts || body.ringCount > 0) &&
          (mesh.geometry !== contacts || contacts.instanceCount > 0)
        if (visible && mesh.geometry instanceof WaterfallGeometry) mesh.geometry.update()
        const u = mesh.material.uniforms
        u.uWaterOrigin.value.set(minX, level, minZ)
        u.uWaterTime.value = body.time
        u.uRingCount.value = body.ringCount
      }
      if (visible) {
        this.visible = true
        if (entry.revision !== body.revision) {
          entry.map.needsUpdate = true
          entry.revision = body.revision
        }
        if (entry.wash && entry.washRevision !== body.washRevision) {
          entry.wash.needsUpdate = true
          entry.washRevision = body.washRevision
        }
      }
    }
  }

  draw(gpu: WebGLRenderer, camera: PerspectiveCamera, frame: WebGLRenderTarget) {
    if (!this.visible) return
    // Take one snapshot for all surfaces. Sampling either attachment of
    // the current framebuffer directly would be a WebGL feedback loop.
    this.under.setSize(frame.width, frame.height)
    gpu.initRenderTarget(this.under)
    gpu.copyTextureToTexture(frame.texture, this.under.texture)
    gpu.copyTextureToTexture(frame.depthTexture!, this.under.depthTexture!)
    gpu.setRenderTarget(frame)
    gpu.render(this.scene, camera)
  }

  private remove(body: WaterSurface) {
    const { meshes, map, wash } = this.entries.get(body)!
    for (const mesh of meshes) {
      this.scene.remove(mesh)
      mesh.geometry.dispose()
      if (mesh.geometry instanceof WaterfallGeometry) mesh.material.uniforms.tBed?.value.dispose()
      mesh.material.dispose()
    }
    map.dispose()
    wash?.dispose()
    this.entries.delete(body)
  }

  dispose() {
    for (const body of this.entries.keys()) this.remove(body)
    this.under.dispose()
  }
}
