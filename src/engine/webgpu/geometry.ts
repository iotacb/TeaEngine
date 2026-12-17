import {
  type BufferAttribute,
  type BufferGeometry,
  type InterleavedBuffer,
  type InterleavedBufferAttribute,
  type InstancedBufferGeometry,
} from 'three'
import { StaticBatch } from '../static-batch'

type Attribute = BufferAttribute | InterleavedBufferAttribute
type Source = BufferAttribute | InterleavedBuffer
type Stream = { gpu: GPUBuffer; version: number; users: number }
type Geometry = { sources: Set<Source> }
const raw = (a: Attribute) => ('data' in a ? a.data : a)
const padded = (s: Source) => s.array instanceof Int16Array && 'itemSize' in s && s.itemSize === 3

function layout(a: Attribute, shaderLocation: number, points: boolean): GPUVertexBufferLayout {
  const s = raw(a),
    data = s.array
  const size = data.BYTES_PER_ELEMENT
  const offset = 'data' in a ? a.offset * size : 0
  const stepMode =
    points || 'isInstancedBufferAttribute' in s || 'isInstancedInterleavedBuffer' in s ? 'instance' : 'vertex'
  const stride = 'stride' in s ? s.stride : s.itemSize
  let format: GPUVertexFormat
  if (data instanceof Float32Array)
    format = a.itemSize === 1 ? 'float32' : (('float32x' + a.itemSize) as GPUVertexFormat)
  else if (data instanceof Int16Array) format = padded(s) ? 'sint16x4' : 'sint16x2'
  else if (data instanceof Uint16Array) format = a.normalized ? 'unorm16x2' : 'uint16x2'
  else if (data instanceof Int8Array && a.normalized) format = 'snorm8x4'
  else if (data instanceof Uint8Array && !a.normalized) format = 'uint8x4'
  else throw Error('Unsupported Tea vertex stream ' + data.constructor.name)
  return { arrayStride: padded(s) ? 8 : stride * size, stepMode, attributes: [{ format, offset, shaderLocation }] }
}

export function vertexLayout(geometry: BufferGeometry, inputs: string[], points: boolean) {
  return inputs.map((name, i) => {
    const attr = geometry.getAttribute(name)
    if (!attr) throw Error('Missing Tea vertex attribute ' + name)
    return layout(attr, i, points)
  })
}

/** Index ranges across static batches and model parts share one allocation
 * per attribute. Dynamic cloth, cascade and spray buffers upload by version. */
export class GeometryStore {
  private readonly streams = new Map<Source, Stream>()
  private readonly retired: GPUBuffer[] = []
  private readonly meshes = new Map<BufferGeometry, Geometry>()
  constructor(private readonly device: GPUDevice) {}

  private stream(geometry: BufferGeometry, source: Source, index = false) {
    let owner = this.meshes.get(geometry)
    if (!owner) {
      owner = { sources: new Set() }
      this.meshes.set(geometry, owner)
      geometry.addEventListener('dispose', this.release)
    }
    let stream = this.streams.get(source)
    if (!stream) {
      const size = padded(source) ? source.count * 8 : Math.ceil(source.array.byteLength / 4) * 4
      const gpu = this.device.createBuffer({
        label: index ? 'Tea indices' : 'Tea vertices',
        size: Math.max(size, 4),
        usage: (index ? GPUBufferUsage.INDEX : GPUBufferUsage.VERTEX) | GPUBufferUsage.COPY_DST,
      })
      stream = { gpu, version: -1, users: 0 }
      this.streams.set(source, stream)
    }
    if (!owner.sources.has(source)) {
      owner.sources.add(source)
      stream.users++
    }
    if (stream.version !== source.version) {
      const { gpu } = stream,
        data = source.array
      const { queue } = this.device
      if (padded(source)) {
        // WebGPU has no three-component signed 16-bit vertex format.
        const upload = new Int16Array(source.count * 4)
        for (let i = 0; i < source.count; i++) {
          upload[i * 4] = data[i * 3]
          upload[i * 4 + 1] = data[i * 3 + 1]
          upload[i * 4 + 2] = data[i * 3 + 2]
        }
        queue.writeBuffer(gpu, 0, upload)
      } else if (data.byteLength % 4) {
        const upload = new Uint8Array(gpu.size)
        upload.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
        queue.writeBuffer(gpu, 0, upload)
      } else if (source.updateRanges.length && stream.version >= 0) {
        const bytes = data.BYTES_PER_ELEMENT
        for (const { start, count } of source.updateRanges) {
          const from = Math.floor((start * bytes) / 4) * 4,
            to = Math.ceil(((start + count) * bytes) / 4) * 4
          if (to > from) queue.writeBuffer(gpu, from, data.buffer, data.byteOffset + from, to - from)
        }
      } else queue.writeBuffer(gpu, 0, data.buffer, data.byteOffset, data.byteLength)
      source.clearUpdateRanges()
      stream.version = source.version
    }
    return stream.gpu
  }

  draw(
    pass: GPURenderPassEncoder,
    geometry: BufferGeometry,
    inputs: string[],
    points: boolean,
    batch: StaticBatch | undefined,
    stats: { calls: number; triangles: number },
    modelCount: number,
    firstInstance: number,
  ) {
    for (let i = 0; i < inputs.length; i++) {
      const a = geometry.getAttribute(inputs[i])
      pass.setVertexBuffer(i, this.stream(geometry, raw(a)))
    }
    const index = geometry.index
    if (index)
      pass.setIndexBuffer(
        this.stream(geometry, index, true),
        index.array instanceof Uint32Array ? 'uint32' : 'uint16',
      )
    if (batch) {
      for (let i = 0; i < batch._multiDrawCount; i++) {
        const count = batch._multiDrawCounts[i]
        pass.drawIndexed(count, 1, batch._multiDrawStarts[i] / 4, 0, firstInstance)
        stats.triangles += count / 3
      }
      stats.calls += batch._multiDrawCount
      return
    }
    const { start, count } = geometry.drawRange
    const length = Math.min(count, (index?.count ?? geometry.getAttribute('position').count) - start)
    const instances =
      'isInstancedBufferGeometry' in geometry ? (geometry as InstancedBufferGeometry).instanceCount : modelCount
    if (length <= 0 || instances <= 0) return
    if (points) pass.draw(4, length, 0, start)
    else if (index) pass.drawIndexed(length, instances, start, 0, firstInstance)
    else pass.draw(length, instances, start, firstInstance)
    stats.calls++
    stats.triangles += points ? length * 2 : (length * instances) / 3
  }

  private release = ({ target }: { target: BufferGeometry }) => {
    const owner = this.meshes.get(target)
    if (!owner) return
    for (const s of owner.sources) {
      const stream = this.streams.get(s)!
      if (--stream.users === 0) {
        this.retired.push(stream.gpu)
        this.streams.delete(s)
      }
    }
    this.meshes.delete(target)
    target.removeEventListener('dispose', this.release)
  }
  collect() {
    for (const buffer of this.retired) buffer.destroy()
    this.retired.length = 0
  }
  dispose() {
    for (const target of this.meshes.keys()) this.release({ target })
    this.collect()
  }
}
