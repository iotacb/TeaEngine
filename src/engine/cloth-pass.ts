import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  DynamicDrawUsage,
  GLSL3,
  Group,
  Mesh,
  RawShaderMaterial,
  Vector4,
  type IUniform,
} from 'three'
import { rgb } from './math'
import type { Cloth } from './cloth'
import type { Pass } from './actors'
import vertex from './shaders/cloth.vert?raw'

type Sheet = {
  mesh: Mesh<BufferGeometry, RawShaderMaterial>
  full: RawShaderMaterial
  mirror: RawShaderMaterial
  overlay?: Mesh
  revision: number
}

/** Use the actor lighting and depth passes but stream unquantized world
 * vertices. Sheer panels composite after the refractive water pass. */
export class ClothPass {
  readonly root = new Group()
  readonly sheer = new Group()
  readonly casters = new Box3()
  private readonly sheets = new Map<Cloth, Sheet>()
  private readonly shadow: RawShaderMaterial

  constructor(
    private readonly uniforms: Record<string, IUniform>,
    private readonly materials: Record<string, RawShaderMaterial>,
  ) {
    this.shadow = new RawShaderMaterial({
      name: 'fabricShadow',
      glslVersion: GLSL3,
      vertexShader: vertex,
      fragmentShader: materials.shadow.fragmentShader,
      side: DoubleSide,
      colorWrite: false,
    })
  }

  private create(cloth: Cloth): Sheet {
    const geometry = new BufferGeometry(),
      uv = new Float32Array(cloth.columns * cloth.rows * 2)
    const indices: number[] = []
    for (let j = 0; j < cloth.rows; j++)
      for (let i = 0; i < cloth.columns; i++) {
        const k = j * cloth.columns + i
        uv[2 * k] = i / (cloth.columns - 1)
        uv[2 * k + 1] = j / (cloth.rows - 1)
        if (!i || !j) continue
        const a = k - cloth.columns - 1,
          b = k - cloth.columns
        indices.push(a, k - 1, b, k - 1, k, b)
      }
    geometry.setIndex(indices)
    geometry.setAttribute('uv', new BufferAttribute(uv, 2))
    geometry.setAttribute('position', new BufferAttribute(cloth.positions, 3).setUsage(DynamicDrawUsage))
    geometry.setAttribute(
      'normal',
      new BufferAttribute(new Float32Array(cloth.positions.length), 3).setUsage(DynamicDrawUsage),
    )
    const transparent = cloth.opacity < 1
    const make = (base: RawShaderMaterial) => {
      const m = new RawShaderMaterial({
        name: base === this.materials.opaque ? 'fabric' : 'fabricMirror',
        glslVersion: GLSL3,
        vertexShader: vertex,
        fragmentShader: base.fragmentShader,
        defines: { ...base.defines, CLOTH: 1 },
        uniforms: {
          ...this.uniforms,
          uFabric: { value: new Vector4(...rgb(cloth.color), cloth.opacity) },
          uTrim: { value: new Vector4(...rgb(cloth.trim ?? cloth.color), cloth.trim === undefined ? 0 : 1) },
        },
        side: DoubleSide,
        transparent,
        depthWrite: !transparent,
      })
      m.forceSinglePass = true
      return m
    }
    const full = make(this.materials.opaque),
      mirror = make(this.materials.reflect)
    const mesh = new Mesh(geometry, full)
    this.root.add(mesh)
    const overlay = transparent ? new Mesh(geometry, full) : undefined
    if (overlay) this.sheer.add(overlay)
    const entry = { mesh, full, mirror, overlay, revision: -1 }
    this.sheets.set(cloth, entry)
    return entry
  }

  sync(items: ReadonlySet<Cloth>) {
    let dirty = 0
    this.casters.makeEmpty()
    for (const cloth of this.sheets.keys())
      if (!items.has(cloth)) {
        this.remove(cloth)
        dirty = 7
      }
    for (const cloth of items) {
      const entry = this.sheets.get(cloth) ?? this.create(cloth)
      const g = entry.mesh.geometry
      if (entry.revision !== cloth.revision) {
        g.attributes.position.needsUpdate = true
        g.computeVertexNormals()
        g.boundingBox = cloth.bounds
        g.computeBoundingSphere()
        entry.revision = cloth.revision
        dirty |= 1 | (cloth.casts ? 2 : 0) | (cloth.reflected ? 4 : 0)
      }
      if (cloth.casts) this.casters.union(g.boundingBox!)
    }
    return dirty
  }

  prepare(pass: Pass) {
    this.root.visible = pass !== 'sun'
    if (!this.root.visible) return
    for (const [cloth, { mesh, full, mirror, overlay }] of this.sheets) {
      mesh.visible = pass === 'full' ? !overlay : pass === 'mirror' ? cloth.reflected : cloth.casts
      mesh.material = pass === 'full' ? full : pass === 'mirror' ? mirror : this.shadow
    }
  }

  updateQuality() {
    for (const { full } of this.sheets.values()) {
      full.defines = { ...this.materials.opaque.defines, CLOTH: 1 }
      full.needsUpdate = true
    }
  }

  private remove(cloth: Cloth) {
    const { mesh, overlay, full, mirror } = this.sheets.get(cloth)!
    mesh.removeFromParent()
    overlay?.removeFromParent()
    mesh.geometry.dispose()
    full.dispose()
    mirror.dispose()
    this.sheets.delete(cloth)
  }
  dispose() {
    for (const cloth of this.sheets.keys()) this.remove(cloth)
    this.shadow.dispose()
  }
}
