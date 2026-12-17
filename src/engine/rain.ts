import {
  CustomBlending,
  DoubleSide,
  Float32BufferAttribute,
  GLSL3,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  OneMinusSrcAlphaFactor,
  RawShaderMaterial,
  Scene,
  SrcAlphaFactor,
  ZeroFactor,
  type IUniform,
  type PerspectiveCamera,
} from 'three'
import { random } from './math'
import type { DrawDevice } from './device'
import vertex from './shaders/rain.vert?raw'
import fragment from './shaders/rain.frag?raw'
import shelter from './shaders/shelter.glsl?raw'

const count = 22000

/** One depth-tested draw including the spray at exposed impact points.
 * Suppress temporal history specifically on the independently moving drops. */
export class RainField {
  readonly scene = new Scene()
  readonly geometry = new InstancedBufferGeometry()
  readonly material: RawShaderMaterial
  constructor(uniforms: Record<string, IUniform>, encoding: string, inspector: boolean) {
    const rng = random(13079)
    this.geometry.setAttribute('position', new Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3))
    this.geometry.setIndex([0, 1, 2, 2, 3, 0])
    this.geometry.setAttribute(
      'seed',
      new InstancedBufferAttribute(
        Float32Array.from({ length: count * 4 }, () => rng()),
        4,
      ),
    )
    this.material = new RawShaderMaterial({
      name: 'rain',
      glslVersion: GLSL3,
      vertexShader: shelter + vertex,
      fragmentShader: encoding + fragment,
      uniforms,
      defines: inspector ? { INSPECT: 1 } : {},
      depthTest: true,
      depthWrite: false,
      transparent: true,
      side: DoubleSide,
      blending: CustomBlending,
      blendSrc: SrcAlphaFactor,
      blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: ZeroFactor,
    })
    this.material.forceSinglePass = true
    const drops = new Mesh(this.geometry, this.material)
    drops.frustumCulled = false
    this.scene.add(drops)
  }
  draw(gpu: DrawDevice, cam: PerspectiveCamera, compact: boolean, intensity: number) {
    this.geometry.instanceCount = Math.floor((compact ? 9300 : count) * (0.48 + intensity * 0.52))
    this.material.uniforms.uDropScale.value = compact ? 1.06 : 0.86
    gpu.render(this.scene, cam)
  }
  dispose() {
    this.geometry.dispose()
    this.material.dispose()
  }
}
