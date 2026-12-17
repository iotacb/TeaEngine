import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  ConstantAlphaFactor,
  CustomBlending,
  DataTexture,
  DepthTexture,
  DoubleSide,
  DynamicDrawUsage,
  FloatType,
  FrontSide,
  GLSL3,
  InstancedBufferGeometry,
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
} from 'three'
import type { Visibility } from './visibility'
import type { ActorLayer } from './actors'
import type { WaterSurface } from './water-surface'
import type { WaterRim } from './water-rim'
import type { WaterField } from './water'
import { terrainGrids } from './water-terrain'
import { WaterfallGeometry, sprayGeometry } from './waterfall-geometry'
import { isWebGPU, type DrawDevice } from './device'
import vertex from './shaders/water.vert?raw'
import fragment from './shaders/water.frag?raw'
import room from './shaders/room.glsl?raw'
import caustics from './shaders/caustics.glsl?raw'
import bubbleVS from './shaders/bubbles.vert?raw'
import bubbleFS from './shaders/bubbles.frag?raw'
import dropVS from './shaders/drop.vert?raw'
import dropFS from './shaders/drop.frag?raw'
import dropShape from './shaders/drop-shape.glsl?raw'
import sheetVS from './shaders/sheet.vert?raw'

type Drawable = Mesh<BufferGeometry, RawShaderMaterial>
type Instances = { mesh: Mesh<InstancedBufferGeometry, RawShaderMaterial>; buffer: InstancedInterleavedBuffer }
type Entry = {
  meshes: Drawable[]
  impacts: ReturnType<typeof sprayGeometry>
  spray: { geometry: InstancedBufferGeometry; buffer?: InstancedInterleavedBuffer }[]
  bubbles?: Instances
  drops?: Instances
  beads?: Instances
  cover?: BufferAttribute
  covered?: boolean
  map: DataTexture
  wash?: DataTexture
  washRevision: number
  box: Box3
  plane: number
  visible: boolean
  revision: number
}

// Extend the boundary itself over the lip. Each strip starts on the
// exact grid vertices. Leave breaks at sealed or missing floor cells.
function washGeometry(rim: WaterRim) {
  const geometry = new BufferGeometry()
  const segments = 6
  const points: number[] = [],
    outward: number[] = [],
    indices: number[] = []
  for (const { i, j, nx, nz, ground, linked } of rim.points) {
    for (let k = 0; k <= segments; k++) {
      const b = points.length / 3,
        a = b - segments - 1
      points.push(i, ground, j)
      outward.push(nx, k / segments, nz)
      if (linked && k) {
        if (nx > 0 || nz < 0) indices.push(a - 1, b, a, a - 1, b - 1, b)
        else indices.push(a - 1, a, b, a - 1, b, b - 1)
      }
    }
  }
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3))
  geometry.setAttribute('aOut', new BufferAttribute(new Float32Array(outward), 3))
  geometry.setIndex(indices)
  return geometry
}

/** Separate from the static scene so the water never casts a solid shadow
 * or samples a mirror while it is being rendered. Allocated on first use. */
export class WaterPass {
  private readonly scene = new Scene()
  private readonly bubbles = new Scene()
  private readonly submergedBubbles = new Scene()
  private readonly drops = new Scene()
  private readonly spray = new Scene()
  private readonly sprayBox = new Box3()
  private readonly particle = new Vector3()
  private showAir = false
  private showSubmergedAir = false
  private refractSpray = false
  showDrops = false
  private readonly reflecting = { value: false }
  private readonly backing = { value: false }
  needsBackdrop = false
  readonly heights: number[] = []
  /** Nearest visible interfaces below and above the viewer. */
  readonly paneBand = new Vector2()
  private readonly entries = new Map<WaterSurface, Entry>()
  private readonly under: WebGLRenderTarget
  private readonly through: WebGLRenderTarget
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
    this.through = new WebGLRenderTarget(1, 1, { type: frame.texture.type })
    this.through.depthTexture = new DepthTexture(1, 1, UnsignedIntType)
  }

  private create(body: WaterSurface) {
    const map = new DataTexture(body.cells, body.columns, body.rows, RGBAFormat, FloatType)
    const wash = body.lastWash && new DataTexture(body.lastWash, body.columns, body.rows, RedFormat, FloatType)
    const plane = this.mirrors.findIndex(y => Math.abs(y - body.restLevel) < 0.025)
    const meshes: Drawable[] = []
    const origin = new Vector3()
    const impacts = sprayGeometry()
    const contacts = sprayGeometry()
    const sheets = new InstancedBufferGeometry()
    const overflow = body.rim?.points.length ? washGeometry(body.rim) : undefined
    const strip = new PlaneGeometry(1, 1, 20, 9)
    sheets.setAttribute('position', strip.getAttribute('position'))
    sheets.setIndex(strip.index)
    sheets.instanceCount = 0
    const params: Record<string, unknown> = {
      tGrid: map,
      tUnder: this.under.texture,
      tFloor: this.under.depthTexture,
      uWaterOrigin: origin,
      uWaterSpan: new Vector2(body.width, body.length),
      uSpacing: new Vector2(body.dx, body.dz),
      uWaves: body.waves,
      uSwell: body.swell,
      uMirrorIndex: plane,
      uWaterColor: new Vector3(...body.color),
      uClarity: body.clarity,
      uRefraction: body.refraction,
      uCapillary: body.capillary,
      uCaustics: body.caustics,
      uBubbles: body.bubbles,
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
      if (geometry === sheets || geometry === contacts) uniforms.tLiquid = { value: this.through.texture }
      uniforms.tBackdrop = { value: this.through.texture }
      uniforms.tBackdropDepth = { value: this.through.depthTexture }
      uniforms.uBackdrop = this.backing
      const defines: Record<string, number> = { WAVE_COUNT: body.waves.length / 4 }
      if (geometry === overflow) defines.OVERFLOW = 1
      if (this.inspectable) defines.INSPECT = 1
      if (geometry instanceof WaterfallGeometry || spray) {
        defines.CASCADE = 1
        if (spray) defines.SPRAY = 1
        if (geometry === sheets) defines.SHEET = 1
        if (geometry === contacts) defines.CONTACT = 1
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
        name:
          geometry === overflow
            ? 'overflow'
            : geometry === sheets
              ? 'sheet'
              : geometry === impacts
                ? 'impact'
                : geometry === contacts
                  ? 'contact'
                  : spray
                    ? 'spray'
                    : geometry instanceof WaterfallGeometry
                      ? 'cascade'
                      : body.ocean
                        ? wash
                          ? 'shore'
                          : 'ocean'
                        : 'pool',
        glslVersion: GLSL3,
        vertexShader: geometry === sheets ? sheetVS : vertex,
        fragmentShader: this.encoding + room + caustics + fragment,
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
      mesh.renderOrder = geometry === sheets ? 1 : spray ? 2 : geometry instanceof WaterfallGeometry ? 1 : 0
      mesh.frustumCulled = false
      meshes.push(mesh)
      const layer = spray ? this.spray : this.scene
      layer.add(mesh)
    }
    // Outside the interactive rectangle, stretch a border of cells to the
    // far plane. It has the same wave phase and spacing at the join.
    const border = body.ocean ? 32 : 0
    const surface = new PlaneGeometry(1, 1, body.columns - 1 + 2 * border, body.rows - 1 + 2 * border)
    const cover = body.ocean ? undefined : new BufferAttribute(new Float32Array(body.columns * body.rows), 1)
    if (cover) surface.setAttribute('aCover', cover.setUsage(DynamicDrawUsage))
    make(surface)
    if (overflow) make(overflow)
    make(impacts, true)
    make(contacts, true)
    make(sheets, true)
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
      cover,
      impacts,
      spray: [{ geometry: contacts }, { geometry: sheets }],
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

  private instances(entry: Entry, data?: Float32Array, small = false): Instances {
    const geometry = data ? sprayGeometry() : new InstancedBufferGeometry()
    const buffer = new InstancedInterleavedBuffer(data ?? new Float32Array(128 * 13), data ? 4 : 13)
    buffer.setUsage(DynamicDrawUsage)
    const rows = small ? 16 : 76
    const base = entry.meshes[0].material
    const defines: Record<string, number> = this.inspectable ? { INSPECT: 1 } : {}
    const uniforms = { ...base.uniforms, uReflectDrops: this.reflecting }
    if (data) {
      geometry.setAttribute('aBubble', new InterleavedBufferAttribute(buffer, 4, 0))
    } else {
      const rings = new PlaneGeometry(1, 1, small ? 20 : 96, rows)
      geometry.setAttribute('position', rings.getAttribute('position'))
      geometry.setIndex(rings.index)
      geometry.setAttribute('aCentre', new InterleavedBufferAttribute(buffer, 3, 0))
      geometry.setAttribute('aRadii', new InterleavedBufferAttribute(buffer, 3, 3))
      geometry.setAttribute('aBend', new InterleavedBufferAttribute(buffer, 4, 6))
      geometry.setAttribute('aJoin', new InterleavedBufferAttribute(buffer, 3, 10))
      Object.assign(defines, { LIFT: 1, ROWS: rows, RIM: small ? 5 : 28, WAVE_COUNT: base.defines.WAVE_COUNT })
      Object.assign(uniforms, {
        tScene: { value: this.through.texture },
        tSceneDepth: { value: this.through.depthTexture },
        tMirror: { value: null },
        tPool: { value: null },
      })
    }
    const material = new RawShaderMaterial({
      name: data ? 'bubbles' : 'lift',
      glslVersion: GLSL3,
      uniforms,
      vertexShader: data ? bubbleVS : dropShape + dropVS,
      fragmentShader: this.encoding + (data ? bubbleFS : room + caustics + dropShape + fragment + dropFS),
      defines,
      side: data ? FrontSide : DoubleSide,
      transparent: !!data,
      depthWrite: !data,
    })
    const mesh = new Mesh(geometry, material)
    mesh.frustumCulled = false
    const layer = data ? this.bubbles : this.drops
    layer.add(mesh)
    return { mesh, buffer }
  }

  private upload({ mesh, buffer }: Instances, count: number) {
    mesh.visible = count > 0
    mesh.geometry.instanceCount = count
    if (!count) return
    buffer.clearUpdateRanges()
    buffer.addUpdateRange(0, count * buffer.stride)
    buffer.needsUpdate = true
  }

  private readonly receivers = new Set<WaterSurface>()
  private readonly projectors = new Map<WaterSurface, number>()

  project(gpu: DrawDevice, resolution: number) {
    if (!isWebGPU(gpu)) return
    const u = this.uniforms
    for (const value of u.uFocusGrid.value) value.w = 0
    if (!resolution || u.uSun.value.y < 0.04) return
    let slot = 0
    for (const [body, index] of this.projectors) {
      const texture = this.entries.get(body)!.map
      gpu.projectCaustics(
        slot++,
        body,
        texture,
        u.tWeather.value,
        u.uSun.value,
        resolution,
        u.uFocusGrid.value[index],
      )
      if (slot === 2) break
    }
  }

  // Shade the actual pool geometry once, before the water bends its image.
  // Retain the mesh-masked path for irregular banks and unbounded oceans.
  private lighting(water: WaterField, camera: PerspectiveCamera) {
    const u = this.uniforms
    this.receivers.clear()
    this.projectors.clear()
    let n = 0,
      fronts = 0
    const add = (body: WaterSurface, reach: number) => {
      const { minX, minZ, width, length, restLevel, depth, time, clarity, caustics, waves } = body
      u.uBasin.value[n].set(minX, minZ, width, length)
      u.uWaterLight.value[n].set(restLevel, reach, caustics, time)
      // Share a short list of expanding wavefronts between the pools.
      // The end index also identifies the next pool's first contact.
      const { rings } = body
      for (let k = 0; k < body.ringCount * 4 && fronts < u.uWaterFronts.value.length; k += 4) {
        const age = time - rings[k + 2]
        const r = 0.08 + age * body.speed * 0.93
        const strength = (rings[k + 3] * Math.min(1, age * 10) * Math.max(0, 1 - age / 2.3)) / (1 + r * 1.3)
        u.uWaterFronts.value[fronts++].set(rings[k], rings[k + 1], r, strength)
      }
      u.uWaterRange.value[n].set(body.masked ? 0 : depth, clarity, body.swell, fronts)
      u.uWaterMotion.value[n].fromArray(waves)
      if (!body.masked) this.receivers.add(body)
      if (body.projectedCaustics && !body.masked && !body.ocean && body.depth > 0.03) this.projectors.set(body, n)
      n++
    }
    for (const body of water.surfaces) {
      if (body.causticReach && body.caustics) add(body, body.causticReach)
      if (n === 4) break
    }
    for (const body of water.surfaces) {
      if (!this.receivers.has(body) && body.caustics && !body.masked && !body.ocean && body.depth > 0.03)
        add(body, 0)
      if (n === u.uBasin.value.length) break
    }
    u.uBasinCount.value = n
    const medium = water.mediumAt(camera.position.toArray())
    if (medium) {
      u.uMedium.value.set(...medium.color, medium.clarity)
      u.uDive.value.set(medium.restLevel, this.receivers.has(medium) ? 0 : medium.caustics, medium.time)
    } else u.uMedium.value.w = 0
  }

  // Spray can leave the basin, but the planar mirror should remain
  // tightly cropped to the pool. Check the moving bounds only if the
  // camera has already turned away from the pool itself.
  private seesSpray(body: WaterSurface, view: Visibility) {
    const spray = body.spray
    if (!spray || (!spray.count && !spray.sheetCount)) return false
    const box = this.sprayBox.makeEmpty()
    for (let k = 0; k < spray.count * 9; k += 9) box.expandByPoint(this.particle.fromArray(spray.data, k))
    const s = spray.sheets
    for (let k = 0; k < spray.sheetCount * 9; k += 9) {
      const t = body.time - s[k + 6]
      box.expandByPoint(this.particle.fromArray(s, k))
      box.expandByPoint(
        this.particle.set(s[k] + s[k + 3] * t, s[k + 1] + (s[k + 4] - 4.905 * t) * t, s[k + 2] + s[k + 5] * t),
      )
    }
    return view.frustum.intersectsBox(box.expandByScalar(spray.sheetCount ? 1 : 0.21))
  }

  prepare(water: WaterField, view: Visibility, camera: PerspectiveCamera, actors: ActorLayer) {
    const bodies = water.surfaces
    this.lighting(water, camera)
    for (const body of this.entries.keys()) if (!bodies.has(body)) this.remove(body)
    this.visible = this.showAir = this.showSubmergedAir = this.showDrops = this.refractSpray = false
    this.hasCascade = false
    this.needsBackdrop = this.backing.value = false
    this.planes = 0
    this.paneBand.set(-1e10, 1e10)
    // Let an independent basin's mirror follow the waterline. Shared
    // mirrors retain the authored height for other visible receivers.
    for (let i = 0; i < this.mirrors.length; i++) this.heights[i] = this.mirrors[i]
    for (const body of bodies) {
      const entry = this.entries.get(body) ?? this.create(body)
      const { box, plane, meshes } = entry
      const { minX, minZ, level } = body
      const margin = body.swell + body.displacementLimit
      const extra = body.ocean ? camera.far * 2 : (body.rim?.reach ?? 0)
      box.min.set(minX - extra, body.restLevel - Math.max(margin, body.depth), minZ - extra)
      box.max.set(minX + body.width + extra, body.restLevel + margin, minZ + body.length + extra)
      for (const { bounds } of body.falls) {
        for (let i = 0; i < 3; i++) {
          box.min.setComponent(i, Math.min(box.min.getComponent(i), bounds[i]))
          box.max.setComponent(i, Math.max(box.max.getComponent(i), bounds[i + 3]))
        }
      }
      const visible = view.frustum.intersectsBox(box)
      if (visible) {
        // Use the surface under the eye for the side test so a diving
        // camera switches with the wave instead of the mean waterline.
        const eye = camera.position
        const local = body.heightAt(eye.x, eye.z) ?? level
        if (eye.y >= local) this.paneBand.x = Math.max(this.paneBand.x, local)
        else this.paneBand.y = Math.min(this.paneBand.y, local)
      } else this.projectors.delete(body)
      const sprayVisible = visible || this.seesSpray(body, view)
      if (
        visible &&
        !body.ocean &&
        body.refraction &&
        body.depth > 0.1 &&
        camera.position.y > level &&
        actors.intersects(box)
      )
        this.needsBackdrop = true
      if (visible && body.bubbleCount) {
        entry.bubbles ??= this.instances(entry, body.air!.data)
        const { x, y, z } = camera.position
        const submerged = y < (body.heightAt(x, z) ?? -Infinity)
        const scene = submerged ? this.submergedBubbles : this.bubbles
        if (entry.bubbles.mesh.parent !== scene) scene.add(entry.bubbles.mesh)
        if (submerged) this.showSubmergedAir = true
        else this.showAir = true
      }
      if (entry.bubbles) this.upload(entry.bubbles, visible ? body.bubbleCount : 0)
      let large = 0,
        small = 0
      const { cover } = entry
      if (entry.covered) cover!.array.fill(0)
      let covered = false
      const eye = camera.position
      const inside = visible && body.volumes.length && body.submerged([eye.x, eye.y, eye.z])
      for (const drop of body.volumes) {
        const [x, y, z] = drop.position
        const h = (drop.waterline - y) / drop.radii[1]
        if (h >= 1 + drop.joint && body.contains(x, z)) continue
        const join = Math.abs(h) < 1 + drop.joint && body.contains(x, z) ? drop.joint : 0
        // From below the waterline the flat underside would otherwise
        // block the view through the neck. The outermost rings overlap
        // the cut by a few cells to cover coarse or oblique footprints.
        if (inside && join && cover) {
          covered = true
          const sx = drop.radii[0] * 3,
            sz = drop.radii[2] * 3
          const i0 = Math.max(0, Math.floor((x - sx - minX) / body.dx))
          const i1 = Math.min(body.columns - 1, Math.ceil((x + sx - minX) / body.dx))
          const j0 = Math.max(0, Math.floor((z - sz - minZ) / body.dz))
          const j1 = Math.min(body.rows - 1, Math.ceil((z + sz - minZ) / body.dz))
          const edge = Math.max(0.08, Math.max(body.dx, body.dz) / Math.min(drop.radii[0], drop.radii[2]))
          for (let j = j0; j <= j1; j++)
            for (let i = i0; i <= i1; i++) {
              const l = Math.sqrt(h * h + drop.section(minX + i * body.dx, minZ + j * body.dz, h))
              const p = j * body.columns + i
              cover.array[p] = Math.max(cover.array[p], Math.min(1, (1 + join - l) / edge - 0.7))
            }
        }
        const distance = Math.hypot(x - camera.position.x, y - camera.position.y, z - camera.position.z)
        const fine = drop.radius > 0.23 || drop.radius > distance * 0.052
        const { buffer } = fine
          ? (entry.drops ??= this.instances(entry))
          : (entry.beads ??= this.instances(entry, undefined, true))
        const k = (fine ? large++ : small++) * buffer.stride
        buffer.array.set(drop.position, k)
        buffer.array.set(drop.radii, k + 3)
        buffer.array.set(drop.bend, k + 6)
        buffer.array[k + 10] = drop.waterline
        buffer.array[k + 11] = join
        buffer.array[k + 12] = drop.velocity[1]
        this.showDrops = true
      }
      if (entry.covered || covered) cover!.needsUpdate = true
      entry.covered = covered
      if (entry.drops) this.upload(entry.drops, large)
      if (entry.beads) this.upload(entry.beads, small)
      if (visible && body.falls.length) this.hasCascade = true
      if (visible && plane >= 0) {
        this.heights[plane] = view.planes & (1 << plane) ? this.mirrors[plane] : level
        if (!entry.visible) view.newReceivers |= 1 << plane
        view.visibleReceivers.push(entry)
        view.planes |= 1 << plane
        this.planes |= 1 << plane
      }
      entry.visible = visible
      entry.impacts.instanceCount = body.ringCount * 80
      if (sprayVisible && (body.spray?.sheetCount || body.spray?.hasLiquid)) this.refractSpray = true
      for (const [i, layer] of entry.spray.entries()) {
        const { geometry } = layer
        const spray = body.spray
        geometry.instanceCount = spray ? (i ? spray.sheetCount : spray.count) : 0
        if (!sprayVisible || !spray || !geometry.instanceCount) continue
        if (!layer.buffer) {
          const buffer = new InstancedInterleavedBuffer(i ? spray.sheets : spray.data, 9)
          buffer.setUsage(DynamicDrawUsage)
          geometry.setAttribute('aCenter', new InterleavedBufferAttribute(buffer, 3, 0))
          geometry.setAttribute('aMotion', new InterleavedBufferAttribute(buffer, 3, 3))
          geometry.setAttribute('aLife', new InterleavedBufferAttribute(buffer, 3, 6))
          layer.buffer = buffer
        }
        layer.buffer.clearUpdateRanges()
        layer.buffer.addUpdateRange(0, geometry.instanceCount * 9)
        layer.buffer.needsUpdate = true
      }
      for (const mesh of meshes) {
        const { SHEET, CONTACT, OVERFLOW } = mesh.material.defines
        mesh.visible =
          (SHEET || CONTACT ? sprayVisible : visible) &&
          (!(mesh.geometry instanceof InstancedBufferGeometry) || mesh.geometry.instanceCount > 0)
        if (OVERFLOW && !body.rim?.active) mesh.visible = false
        if (visible && mesh.geometry instanceof WaterfallGeometry) mesh.geometry.update()
        const u = mesh.material.uniforms
        u.uCaustics.value = this.receivers.has(body) ? 0 : body.caustics
        u.uWaterOrigin.value.set(minX, body.restLevel, minZ)
        u.uWaterTime.value = body.time
        u.uRingCount.value = body.ringCount
      }
      if (sprayVisible) this.visible = true
      if (visible) {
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

  reflect(gpu: DrawDevice, camera: PerspectiveCamera) {
    if (!this.showDrops) return
    this.reflecting.value = true
    this.bindMirrors(false)
    gpu.render(this.drops, camera)
    this.reflecting.value = false
  }

  private bindMirrors(visible: boolean) {
    for (const object of this.drops.children) {
      const u = (object as Drawable).material.uniforms
      u.tMirror.value = visible ? this.uniforms.tMirror.value : null
      u.tPool.value = visible ? this.uniforms.tPool.value : null
    }
  }

  // Keep the tiles behind floating actors available to a bent ray.
  // The drop pass can reuse the same target once the surface is complete.
  backdrop(gpu: DrawDevice, frame: WebGLRenderTarget) {
    this.snapshot(gpu, frame, this.through)
    this.backing.value = true
  }

  drawSurface(gpu: DrawDevice, camera: PerspectiveCamera, frame: WebGLRenderTarget) {
    if (!this.visible && !this.showDrops) return
    // Include the bubbles in the transmitted image so waves bend them
    // too. Suspended drops sample the completed pool in a second pass.
    if (this.showAir) gpu.render(this.bubbles, camera)
    this.snapshot(gpu, frame, this.under)
    if (this.visible) gpu.render(this.scene, camera)
    // Inside the basin, bubbles are on the eye's side of the interface.
    // Test against the underside so upward views retain the foreground.
    if (this.showSubmergedAir) gpu.render(this.submergedBubbles, camera)
  }

  // Suspended water refracts the completed basin and its dry glazing.
  drawSpray(gpu: DrawDevice, camera: PerspectiveCamera, frame: WebGLRenderTarget) {
    if (this.showDrops) {
      this.snapshot(gpu, frame, this.through)
      this.bindMirrors(true)
      gpu.render(this.drops, camera)
    }
    // Thin sheets bend the completed liquid behind them. Reuse the
    // transmission target only after all of the solid caps have drawn.
    if (this.refractSpray) this.snapshot(gpu, frame, this.through, false)
    // Spray is translucent and cannot write depth. Composite it only
    // after the connected surface so foreground jets survive the merge.
    if (this.visible) gpu.render(this.spray, camera)
  }

  private snapshot(gpu: DrawDevice, frame: WebGLRenderTarget, copy: WebGLRenderTarget, depth = true) {
    // Take one snapshot for all surfaces. Sampling either attachment of
    // the current framebuffer directly would be a WebGL feedback loop.
    copy.setSize(frame.width, frame.height)
    gpu.initRenderTarget(copy)
    gpu.copyTextureToTexture(frame.texture, copy.texture)
    if (depth) gpu.copyTextureToTexture(frame.depthTexture!, copy.depthTexture!)
    gpu.setRenderTarget(frame)
  }

  private remove(body: WaterSurface) {
    const { meshes, map, wash, bubbles, drops, beads } = this.entries.get(body)!
    for (const instances of [bubbles, drops, beads]) {
      if (!instances) continue
      instances.mesh.removeFromParent()
      instances.mesh.geometry.dispose()
      instances.mesh.material.dispose()
    }
    for (const mesh of meshes) {
      mesh.removeFromParent()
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
    this.through.dispose()
  }
}
