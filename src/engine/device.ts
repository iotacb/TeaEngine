import type { WebGLRenderer } from 'three'
import type { WebGPUDriver } from './webgpu/driver'

export type Backend = 'webgl2' | 'webgpu'
export type Output = 'sdr' | 'hdr'
export type DrawDevice = WebGLRenderer | WebGPUDriver

export function isWebGPU(gpu: DrawDevice): gpu is WebGPUDriver {
  return 'isTeaWebGPU' in gpu
}
export function deviceLost(gpu: DrawDevice) {
  return isWebGPU(gpu) ? gpu.lost : gpu.getContext().isContextLost()
}

// Resolve the real adapter before downloading the optional native driver.
export async function requestWebGPUDevice(hardwareOnly: boolean) {
  if (!navigator.gpu) throw Error('WebGPU requires a supported browser and a secure context')
  const adapter = await navigator.gpu.requestAdapter()
  if (!adapter || (hardwareOnly && adapter.info?.isFallbackAdapter)) throw Error('No suitable WebGPU adapter')
  // Accept large light atlases when available without requiring an
  // optional feature or raising the minimum hardware profile.
  return adapter.requestDevice({
    label: 'TeaEngine',
    requiredLimits: {
      maxTextureDimension2D: adapter.limits.maxTextureDimension2D,
      maxTextureDimension3D: adapter.limits.maxTextureDimension3D,
      maxBufferSize: adapter.limits.maxBufferSize,
    },
  })
}
