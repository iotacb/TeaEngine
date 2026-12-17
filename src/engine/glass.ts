import {
  Box3,
  DepthTexture,
  Frustum,
  Matrix4,
  Mesh,
  UnsignedIntType,
  WebGLRenderTarget,
  type PerspectiveCamera,
  type RawShaderMaterial,
  type Vector3,
  type Material,
  type Scene,
} from 'three'
import type { DrawDevice } from './device'
import { StaticBatch } from './static-batch'
import { Kind } from './types'
import type { Content } from './load'
import type { WaterPass } from './water-pass'

/** Share a colour/depth snapshot between all panes on the same side of
 * the water. A camera that sees no glass needs no extra copy. */
export class GlassPass {
  private readonly backdrop: WebGLRenderTarget
  private readonly vp = new Matrix4()
  private readonly frustum = new Frustum()
  private layerMask = 1
  private readonly others = new Set<Material>()
  private readonly staticBounds = new Box3()
  private readonly moving = new Box3()
  private readonly visible = new Box3()
  constructor(
    frame: WebGLRenderTarget,
    private readonly glass: RawShaderMaterial,
    pieces: Content['pieces'],
  ) {
    // All static panes share one mesh whose own geometry describes
    // only its first range. Include the bounds of every glass range.
    for (const { part, geometry } of pieces)
      if (!part.model && part.kind === Kind.glass) this.staticBounds.union(geometry.boundingBox!)
    this.backdrop = new WebGLRenderTarget(1, 1, { type: frame.texture.type })
    this.backdrop.depthTexture = new DepthTexture(1, 1, UnsignedIntType)
    this.backdrop.texture.name = 'Glass transmission'
  }
  private collect = (node: Scene['children'][number]) => {
    if (!(node.layers.mask & this.layerMask)) return
    // Games may add points, lines and sprites on WebGL. Exclude all
    // other drawables from the pane captures, including children of a
    // hidden material whose own Object3D is still visible.
    const material = (node as { material?: Material | Material[] }).material
    if (!material) return
    if (material === this.glass && node instanceof Mesh) {
      if (node instanceof StaticBatch) this.visible.union(this.staticBounds)
      else if (!node.frustumCulled || this.frustum.intersectsObject(node))
        this.visible.union(this.moving.copy(node.geometry.boundingBox!).applyMatrix4(node.matrixWorld))
    } else if (Array.isArray(material)) {
      for (const m of material) if (m.visible) this.others.add(m)
    } else if (material.visible) this.others.add(material)
  }
  private panes(gpu: DrawDevice, scene: Scene, cam: PerspectiveCamera, frame: WebGLRenderTarget) {
    const copy = this.backdrop
    copy.setSize(frame.width, frame.height)
    gpu.initRenderTarget(copy)
    gpu.copyTextureToTexture(frame.texture, copy.texture)
    gpu.copyTextureToTexture(frame.depthTexture!, copy.depthTexture!)
    gpu.setRenderTarget(frame)
    gpu.render(scene, cam)
  }
  draw(gpu: DrawDevice, scene: Scene, cam: PerspectiveCamera, frame: WebGLRenderTarget, water?: WaterPass) {
    this.visible.makeEmpty()
    this.others.clear()
    this.layerMask = cam.layers.mask
    this.frustum.setFromProjectionMatrix(this.vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse))
    scene.traverseVisible(this.collect)
    if (this.visible.isEmpty() || !this.glass.visible) {
      gpu.render(scene, cam)
      water?.drawSurface(gpu, cam, frame)
      return
    }
    // Keep parent transforms and visibility intact, including actors
    // parented to other actors with both opaque and transparent pieces.
    const clip: Vector3 = this.glass.uniforms.uPaneClip.value
    const band = water?.paneBand
    const near = !band || (this.visible.max.y >= band.x && this.visible.min.y < band.y)
    const far = band && (this.visible.min.y < band.x || this.visible.max.y >= band.y)
    try {
      this.glass.visible = false
      gpu.render(scene, cam)
      this.glass.visible = true
      for (const m of this.others) m.visible = false
      // Behind the interface the water refracts the window. In front
      // of it the window must instead refract the completed water. Only
      // split the geometry if panes actually span both depth layers.
      if (far) {
        clip.set(band.x, band.y, near ? -1 : 0)
        this.panes(gpu, scene, cam, frame)
      }
      water?.drawSurface(gpu, cam, frame)
      if (near) {
        clip.z = far ? 1 : 0
        this.panes(gpu, scene, cam, frame)
      }
    } finally {
      clip.z = 0
      this.glass.visible = true
      for (const m of this.others) m.visible = true
      this.others.clear()
    }
  }
  get color() {
    return this.backdrop.texture
  }
  get depth() {
    return this.backdrop.depthTexture
  }
  dispose() {
    this.backdrop.dispose()
  }
}
