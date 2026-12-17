import assert from 'node:assert/strict'

// Use the second light slot for a controlled pool under an overhead sun.
// Changing the live height grid must redistribute flux even with no wind,
// analytic swell, short waves, time-based shader noise or camera motion.
export async function checkCaustics(page) {
  const result = await page.evaluate(async () => {
    const r = window.tea
    const gpu = r.gpu,
      device = gpu.device
    const reference = [...r.water.surfaces].find(s => s.projectedCaustics)
    const active = r.uniforms.uFocusGrid.value.find(grid => grid.w > 0)
    if (!reference || !active || !gpu.caustics) throw Error('Pool did not project any light')
    const original = r.waterPass.entries.get(reference).map
    const test = new reference.constructor({
      center: [0, 0, 0],
      size: [4, 4],
      depth: 1,
      resolution: 64,
      swell: 0,
      capillary: 0,
      projectedCaustics: 1,
    })
    const map = new original.constructor(test.cells, test.columns, test.rows, original.format, original.type)
    const sun = r.uniforms.uSun.value.clone().set(0, 1, 0)
    const setting = active.clone()
    async function read() {
      map.needsUpdate = true
      gpu.projectCaustics(1, test, map, r.content.weather, sun, 43, setting)
      gpu.submit()
      const { x: w, y: h, z: offset } = setting
      const bytes = w * h * 4
      const buf = device.createBuffer({ size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })
      try {
        const encoder = device.createCommandEncoder()
        encoder.copyBufferToBuffer(gpu.caustics.density, offset * 4, buf, 0, bytes)
        device.queue.submit([encoder.finish()])
        await buf.mapAsync(GPUMapMode.READ)
        const flux = new Float32Array(buf.getMappedRange())
        let sum = 0,
          count = 0,
          peak = 0,
          low = Infinity
        for (let j = 4; j < h - 4; j++)
          for (let i = 4; i < w - 4; i++) {
            const value = flux[j * w + i]
            if (!Number.isFinite(value) || value < 0) throw Error('Invalid water flux')
            sum += value
            peak = Math.max(peak, value)
            low = Math.min(low, value)
            count++
          }
        return { mean: sum / count, peak, low }
      } finally {
        buf.destroy()
      }
    }
    try {
      const flat = await read()
      test.disturb(0, 0, 2, 0.22)
      test.advance(0.065)
      const splash = await read()
      return { flat, splash, active: active.toArray(), error: window.graphicsError(r) }
    } finally {
      map.dispose()
    }
  })
  console.log('Pool light density', result)
  assert.equal(result.error, 0)
  assert.ok(result.active[0] >= 32 && result.active[1] >= 32 && result.active[2] === 0)
  assert.ok(Math.abs(result.flat.mean - 1) < 0.001 && result.flat.peak - result.flat.low < 0.004)
  assert.ok(Math.abs(result.splash.mean - 1) < 0.002, 'An isolated ripple changed the total flux')
  assert.ok(result.splash.peak > 1.1 && result.splash.low < 0.9, 'Light did not respond to the simulated ripple')
}
