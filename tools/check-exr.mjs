import assert from 'node:assert/strict'
import { FloatType } from 'three'
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js'

// Use an odd row length and a partial ZIP block. Read the file back
// independently of the encoder, including the half-float channel types.
export async function checkEXR(page, reference) {
  const shot = await page.evaluate(async () => {
    const { tea: r } = window
    if (!r.canRenderEXR) {
      try {
        await r.renderEXR({ maxSide: 128 })
      } catch (error) {
        if (String(error).includes('requires WebGPU')) return
        throw error
      }
      throw Error('Unsupported capture silently returned a file')
    }
    const { divider, hdrHeadroom } = r
    const { contrast, exposure } = r.look
    const capture = async () => {
      const file = await r.renderEXR({ maxSide: 319, samples: 4 })
      if (file.type !== 'image/x-exr') throw Error('Unexpected image type')
      const bytes = new Uint8Array(await file.arrayBuffer())
      let text = ''
      for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
      return btoa(text)
    }
    try {
      const a = await capture()
      r.divider = 1
      r.hdrHeadroom = 1
      r.look.contrast = 0.6
      r.look.exposure = exposure * 0.15
      const b = await capture()
      if (a !== b) throw Error('Camera grade or inspector leaked into scene radiance')
      return { file: a, error: window.graphicsError(r), backend: r.backend }
    } finally {
      r.divider = divider
      r.hdrHeadroom = hdrHeadroom
      r.look.contrast = contrast
      r.look.exposure = exposure
      r.resetHistory()
    }
  })
  if (!shot) return
  const buffer = Uint8Array.from(Buffer.from(shot.file, 'base64')).buffer
  const { header, width, height, data } = new EXRLoader().setDataType(FloatType).parse(buffer)
  assert.equal(shot.error, 0)
  assert.equal(width, 319)
  assert.equal(height, 179)
  assert.deepEqual(
    header.channels.map(c => c.pixelType),
    [1, 1, 1, 1],
  )
  let peak = 0,
    bright = 0,
    invalid = 0
  for (let i = 0; i < data.length; i++) {
    if (!Number.isFinite(data[i]) || data[i] < 0 || (i % 4 === 3 && data[i] !== 1)) invalid++
    if (data[i] > 1) bright++
    peak = Math.max(peak, data[i])
  }
  console.log('Pool OpenEXR', shot.backend, { width, height, peak, bright, invalid })
  assert.equal(invalid, 0)
  assert.ok(peak > 4 && bright > 100, 'Lost HDR highlights')
  // Loader data has a lower-left origin. Compare a simple preview with
  // the existing top-down SDR photograph to catch accidental inversion.
  function difference(flipped) {
    let sum = 0
    for (let y = 0; y < 45; y++)
      for (let x = 0; x < 80; x++) {
        const row = Math.floor((((flipped ? y : 44 - y) + 0.5) * height) / 45)
        const col = Math.floor(((x + 0.5) * width) / 80)
        const g = data[(row * width + col) * 4 + 1]
        sum += Math.abs(255 * Math.sqrt(g / (0.55 + g)) - reference[(y * 80 + x) * 3 + 1])
      }
    return sum
  }
  assert.ok(difference(false) < difference(true), 'OpenEXR orientation differs from the SDR print')
}
