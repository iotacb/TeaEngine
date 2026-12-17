import { Matrix4, type Camera, type Object3D, type RawShaderMaterial } from 'three'

export type Field = { name: string; offset: number; width: number; count: number; integer: boolean }
export type Parameters = { size: number; fields: Field[] }
type Page = {
  buffer: GPUBuffer
  floats: Float32Array<ArrayBuffer>
  ints: Int32Array
  group: GPUBindGroup
  used: number
}
const align = (n: number) => Math.ceil(n / 256) * 256
const capacity = 512 * 1024
// Two mat4s in the vertex shader's read-only storage view. The transform
// records and uniforms share an upload and never overlap within a page.
const poseBytes = 128
export const maxInstances = 512

/** Advance only on a submitted main view, never on a shadow, a cube
 * face or an actor pick. Reappearing objects have no valid prior pose. */
export class ObjectHistory {
  private readonly poses = new WeakMap<Object3D, { current: Matrix4; previous: Matrix4; frame: number }>()
  private frame = 1
  read(object: Object3D) {
    let pose = this.poses.get(object)
    if (!pose) {
      pose = { current: new Matrix4(), previous: new Matrix4(), frame: -1 }
      this.poses.set(object, pose)
    }
    if (pose.frame !== this.frame) {
      if (pose.frame === this.frame - 1) pose.previous.copy(pose.current)
      else pose.previous.multiplyScalar(0)
      pose.current.copy(object.matrixWorld)
      pose.frame = this.frame
    }
    return pose.previous
  }
  advance() {
    this.frame++
  }
}

function write(page: Page, stage: Parameters, mat: RawShaderMaterial, camera: Camera) {
  const values = page.floats,
    start = page.used
  for (const field of stage.fields) {
    const { name, offset, width, count, integer } = field
    const base = offset + start / 4
    const value =
      name === 'projectionMatrix'
        ? camera.projectionMatrix
        : name === 'viewMatrix'
          ? camera.matrixWorldInverse
          : name === 'cameraPosition'
            ? camera.position
            : (mat.uniforms[name]?.value ?? mat.defines[name] ?? 0)
    if (integer) page.ints[base] = Number(value)
    else if (count === 1) {
      if (width === 1) values[base] = value
      else if (value?.toArray) value.toArray(values, base)
      else if (value) values.set(value, base)
      else values.fill(0, base, base + width)
    } else if (width === 4 && value instanceof Float32Array) {
      values.set(value, base)
      if (value.length < count * 4) values.fill(0, base + value.length, base + count * 4)
    } else {
      for (let i = 0; i < count; i++) {
        const target = base + 4 * i,
          element = value[i]
        if (width === 1) values[target] = element ?? 0
        else if (element?.toArray) element.toArray(values, target)
        else values.fill(0, target, target + width)
      }
    }
  }
  page.used += align(stage.size)
  return start
}

/** One upload per page. Each draw records offsets into an immutable
 * snapshot, so later camera changes cannot affect earlier passes. */
export class ParametersBuffer {
  private readonly pages: Page[] = []
  private flux?: GPUBuffer
  private readonly motion = new ObjectHistory()
  private index = 0
  private readonly offsets = new Uint32Array(2)
  readonly layout: GPUBindGroupLayout
  constructor(
    private readonly device: GPUDevice,
    private readonly maxSize: number,
  ) {
    this.layout = device.createBindGroupLayout({
      label: 'Tea draw parameters',
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX,
          buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: maxSize },
        },
        {
          binding: 1,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: maxSize },
        },
        {
          binding: 2,
          visibility: GPUShaderStage.VERTEX,
          buffer: { type: 'read-only-storage', minBindingSize: poseBytes },
        },
        {
          binding: 3,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: 'read-only-storage', minBindingSize: 4 },
        },
      ],
    })
  }
  // A dry world needs no additional allocation. Its projection weights
  // are all zero, so a four-byte slice is a sufficient inactive binding.
  private group(buffer: GPUBuffer) {
    return this.device.createBindGroup({
      layout: this.layout,
      entries: [
        { binding: 0, resource: { buffer, size: this.maxSize } },
        { binding: 1, resource: { buffer, size: this.maxSize } },
        { binding: 2, resource: { buffer } },
        { binding: 3, resource: this.flux ? { buffer: this.flux } : { buffer, size: 4 } },
      ],
    })
  }
  useCaustics(flux: GPUBuffer) {
    if (flux === this.flux) return
    this.flux = flux
    for (const page of this.pages) page.group = this.group(page.buffer)
  }
  private newPage(): Page {
    const buffer = this.device.createBuffer({
      label: 'Tea draw page',
      size: capacity,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    })
    const group = this.group(buffer)
    const floats = new Float32Array(capacity / 4)
    return { buffer, floats, ints: new Int32Array(floats.buffer), group, used: 0 }
  }
  bind(
    pass: GPURenderPassEncoder,
    vertex: Parameters,
    fragment: Parameters,
    mat: RawShaderMaterial,
    camera: Camera,
    models: readonly Object3D[] | undefined,
    motion: boolean,
  ) {
    let page = (this.pages[this.index] ??= this.newPage())
    const bytes = align((models?.length ?? 0) * poseBytes)
    if (page.used + bytes + align(vertex.size) + this.maxSize > capacity)
      page = this.pages[++this.index] ??= this.newPage()
    const firstInstance = models ? page.used / poseBytes : 0
    if (models) {
      for (let i = 0; i < models.length; i++) {
        const base = (firstInstance + i) * (poseBytes / 4)
        const model = models[i]
        model.matrixWorld.toArray(page.floats, base)
        if (motion) this.motion.read(model).toArray(page.floats, base + 16)
      }
      page.used += bytes
    }
    this.offsets[0] = write(page, vertex, mat, camera)
    this.offsets[1] = write(page, fragment, mat, camera)
    pass.setBindGroup(0, page.group, this.offsets)
    return firstInstance
  }
  submit() {
    this.motion.advance()
    for (const page of this.pages) {
      if (!page.used) break
      this.device.queue.writeBuffer(page.buffer, 0, page.floats.buffer, 0, page.used)
      page.used = 0
    }
    this.index = 0
  }
  dispose() {
    for (const page of this.pages) page.buffer.destroy()
    this.pages.length = 0
  }
}
