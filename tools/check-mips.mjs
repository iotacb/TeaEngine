import assert from 'node:assert/strict'

// Upload miniature material arrays through the same filter as the game.
// Reading the lower level catches gamma errors and roughness/metal leaks
// that are difficult to identify from a moving screenshot.
export async function checkMips(page) {
  const values = await page.evaluate(async () => {
    const { gpu, content } = window.tea
    const { device } = gpu
    const DataArrayTexture = content.albedo.constructor
    async function read(layers, settings) {
      const tex = new DataArrayTexture(new Uint8Array(layers.flat(2)), 2, 2, layers.length)
      tex.generateMipmaps = true
      tex.userData = settings
      tex.needsUpdate = true
      const buffer = device.createBuffer({
        size: layers.length * 256,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      })
      try {
        const { gpu: texture } = gpu.images.get(tex)
        const encoder = device.createCommandEncoder()
        encoder.copyTextureToBuffer({ texture, mipLevel: 1 }, { buffer, bytesPerRow: 256, rowsPerImage: 1 }, [
          1,
          1,
          layers.length,
        ])
        device.queue.submit([encoder.finish()])
        await buffer.mapAsync(GPUMapMode.READ)
        const pixels = new Uint8Array(buffer.getMappedRange())
        return layers.map((_, i) => [...pixels.slice(i * 256, i * 256 + 4)])
      } finally {
        tex.dispose()
        buffer.destroy()
      }
    }
    const pair = (a, b) => [a, b, a, b]
    const color = await read(
      [pair([0, 0, 0, 255], [255, 255, 255, 255]), pair([150, 189, 78, 255], [0, 0, 0, 0])],
      content.albedo.userData,
    )
    const detail = await read(
      [
        pair([128, 128, 64, 146], [128, 128, 128, 146]),
        pair([64, 128, 64, 146], [192, 128, 128, 146]),
        pair([64, 128, 64, 255], [192, 128, 128, 255]),
        pair([20, 96, 238, 255], [140, 52, 10, 255]),
      ],
      { reliefLayers: 3 },
    )
    return { color, detail }
  })
  const { color, detail } = values
  const close = (actual, expected) =>
    assert.ok(
      expected.every((n, i) => Math.abs(actual[i] - n) <= 1),
      'Unexpected mip. Got ' + actual + ', expected ' + expected,
    )
  close(color[0], [186, 186, 186, 255])
  close(color[1], [150, 189, 78, 128])
  close(detail[0], [128, 128, 96, 146])
  close(detail[1], [128, 128, 96, 188])
  close(detail[2], [128, 128, 96, 255])
  close(detail[3], [80, 74, 124, 255])
  console.log('Verified linear-light colour, alpha edges, normal variance, scalar fallback and mask filtering.')
}
