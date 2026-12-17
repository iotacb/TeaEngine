import assert from 'node:assert/strict'

// Move two instances of the same model in opposite directions. Read the
// motion attachment itself, before temporal reconstruction and sharpening.
export async function checkMotion(page) {
  const result = await page.evaluate(async () => {
    const r = window.tea
    const { device, images, motionTarget } = r.gpu
    const ring = r.actors.spawn('ring')
    const other = r.actors.spawn('ring')
    ring.position.set(23.23, 1.7, 1.6)
    other.position.set(24.77, 1.7, 1.6)
    r.resetHistory()
    r.draw(0, 0)
    ring.position.x += 0.12
    other.position.x -= 0.12
    r.draw(0, 0)
    const texture = images.target(motionTarget).colors.at(-1).gpu
    const { width, height } = texture
    const pitch = Math.ceil((width * 8) / 256) * 256
    const buffer = device.createBuffer({
      size: pitch * height,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })
    try {
      const enc = device.createCommandEncoder()
      enc.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: pitch }, [width, height])
      device.queue.submit([enc.finish()])
      await buffer.mapAsync(GPUMapMode.READ)
      const data = new Uint16Array(buffer.getMappedRange())
      const half = h =>
        (h & 0x8000 ? -1 : 1) * ((h & 1023) + (h & 0x7c00 ? 1024 : 0)) * 2 ** (Math.max(1, (h >> 10) & 31) - 25)
      let moving = 0,
        reverse = 0,
        vertical = 0,
        invalid = 0
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const i = (y * pitch) / 2 + x * 4
          if (!data[i + 3]) continue
          for (let j = 0; j < 4; j++) if ((data[i + j] & 0x7c00) === 0x7c00) invalid++
          const xMotion = half(data[i]) * width
          if (Math.abs(xMotion) > 4) {
            if (xMotion < 0) moving++
            else reverse++
            vertical += Math.abs(half(data[i + 1])) * height
          }
        }
      return { moving, reverse, invalid, residual: vertical / Math.max(1, moving + reverse) }
    } finally {
      r.actors.despawn(ring)
      r.actors.despawn(other)
      buffer.destroy()
    }
  })
  console.log('Pool motion vectors', result)
  assert.equal(result.invalid, 0)
  assert.ok(result.moving > 250, 'Moving ring has no backward velocity')
  assert.ok(result.reverse > 250, 'The second instance lost its independent velocity')
  assert.ok(result.residual < 0.02, 'Projection jitter leaked into velocity')
}
