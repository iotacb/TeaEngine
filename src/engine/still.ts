import { DataTexture, FloatType, HalfFloatType, RGBAFormat, type WebGLRenderTarget } from 'three'
import { deviceLost, isWebGPU, type DrawDevice } from './device'

export type StillOptions = {
  /** Requested long edge, subject to the device and pixel budget. */
  maxSide?: number
  /** One centred sample, a four-point rotated grid, or eight subpixel samples. */
  samples?: 1 | 4 | 8
}

export function printSize(aspect: number, compact: boolean, limit: number, edge = compact ? 1600 : 2560) {
  if (!Number.isFinite(aspect) || aspect <= 0 || !Number.isInteger(edge) || edge <= 0)
    throw Error('A still needs a positive aspect ratio and a positive integer edge')
  const ratio = Math.min(aspect, 1 / aspect)
  const pixels = compact ? 1_200_000 : Math.min(8_294_400, Math.max(3_686_400, (edge * edge * 9) / 16))
  const long = Math.max(1, Math.min(edge, limit, compact ? 1600 : 3840, Math.floor(Math.sqrt(pixels / ratio))))
  const short = Math.max(1, Math.min(Math.floor(pixels / long), Math.round(long * ratio)))
  return aspect > 1 ? ([long, short] as const) : ([short, long] as const)
}

/** Queue the read before relinquishing the framebuffer. WebGL's origin
 * is at the lower left. Reverse the rows in place with one line of scratch. */
export async function readStill(gpu: DrawDevice, target: WebGLRenderTarget) {
  const { width, height } = target
  const stride = width * 4
  const pixels = new Uint8Array(stride * height)
  await gpu.readRenderTargetPixelsAsync(target, 0, 0, width, height, pixels)
  if (deviceLost(gpu)) throw Error('Context lost while developing photograph')
  const row = new Uint8Array(stride)
  for (let y = 0; y < Math.floor(height / 2); y++) {
    const a = y * stride,
      b = (height - y - 1) * stride
    row.set(pixels.subarray(a, a + stride))
    pixels.copyWithin(a, b, b + stride)
    pixels.set(row, b)
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw Error('Could not allocate photograph')
  ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), width, height), 0, 0)
  return canvas
}

/** Both renderers keep offscreen rows bottom-up. EXRExporter reverses
 * the scanlines while packing the file. Start the copy before the first
 * await so the caller can immediately release or reuse the targets. */
export async function readEXR(gpu: DrawDevice, target: WebGLRenderTarget) {
  const { width, height } = target
  const length = width * height * 4
  let data: Uint16Array<ArrayBuffer> | Float32Array<ArrayBuffer>
  if (isWebGPU(gpu)) {
    data = new Uint16Array(length)
    await gpu.readRenderTargetPixelsAsync(target, 0, 0, width, height, data)
  } else {
    data = new Float32Array(length)
    await gpu.readRenderTargetPixelsAsync(target, 0, 0, width, height, data)
  }
  if (deviceLost(gpu)) throw Error('Context lost while developing HDR photograph')
  const { EXRExporter } = await import('three/addons/exporters/EXRExporter.js')
  const type = data instanceof Uint16Array ? HalfFloatType : FloatType
  const source = new DataTexture(data, width, height, RGBAFormat, type)
  const bytes = await new EXRExporter().parse(source, { type: HalfFloatType })
  return new Blob([bytes], { type: 'image/x-exr' })
}
