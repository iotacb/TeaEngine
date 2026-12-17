import assert from 'node:assert/strict'
import { preview } from 'vite'
import sharp from 'sharp'
import { launch, watchGraphics } from './browser.mjs'
import { checkEXR } from './check-exr.mjs'
import { checkFinishes } from './check-finishes.mjs'
import { checkCaustics } from './check-caustics.mjs'
import { checkGlass } from './check-glass.mjs'
import { checkMips } from './check-mips.mjs'
import { checkMotion } from './check-motion.mjs'

// Exercise the built game. No source imports or test-only shader variants.
const server = await preview({
  configFile: false,
  preview: { host: '127.0.0.1', port: 0, open: false },
  logLevel: 'error',
})
const url = server.resolvedUrls.local[0] + 'water.html?inspect&'
const issues = []
let browser

async function pool(query, fallback) {
  const page = await browser.newPage({ viewport: { width: 832, height: 468 } })
  const driverRequests = []
  page.on('request', req => {
    if (/\/driver-.*\.js$/.test(req.url())) driverRequests.push(req.url())
  })
  page.on('pageerror', e => issues.push(e.message))
  page.on('console', m => {
    if (m.type() === 'error') {
      issues.push(m.text())
      console.error(m.text().slice(-1200))
    }
  })
  await watchGraphics(page)
  if (fallback)
    await page.addInitScript(mode => {
      const value =
        mode === 'missing'
          ? undefined
          : {
              requestAdapter: async () =>
                mode === 'no-adapter'
                  ? null
                  : {
                      info: { isFallbackAdapter: mode === 'software' },
                      limits: {},
                      requestDevice: async () => {
                        if (mode === 'software') throw Error('Must skip software adapter')
                        throw Error('Device unavailable')
                      },
                    },
            }
      Object.defineProperty(navigator, 'gpu', { value })
    }, fallback)
  await page.goto(url + query + '#pool')
  await page.waitForFunction(
    () => window.runtime?.time > 0.03 || document.querySelector('output')?.textContent.includes('Could not load'),
  )
  assert.deepEqual(issues, [])
  const result = await page.evaluate(() => {
    const { tea: r, runtime } = window
    runtime.stop()
    runtime.choose('high')
    r.divider = 0
    return [r.backend, r.output, r.floatHDR]
  })
  if (fallback) assert.deepEqual(driverRequests, [], 'Unavailable WebGPU downloaded native shaders')
  if (result[0] === 'webgpu') assert.ok(driverRequests.length > 0)
  await page.keyboard.press('r')
  console.log(query || 'no WebGPU', result)
  return { page, result }
}

// The Pool doesn't visit every combination of MRTs, lights, cloth and
// quality defines. Have the adapter validate the actual shipped archive.
async function checkModules(page) {
  const { count, errors } = await page.evaluate(async () => {
    const { programs, device } = window.tea.gpu
    const { stages } = programs.data
    const errors = []
    for (const [index, stage] of stages.entries()) {
      const module = device.createShaderModule({ label: 'Tea stage ' + index, code: stage.code })
      const info = await module.getCompilationInfo()
      for (const m of info.messages)
        if (m.type === 'error') errors.push({ index, line: m.lineNum, message: m.message })
    }
    return { count: stages.length, errors }
  })
  assert.deepEqual(errors, [])
  console.log('Validated', count, 'shipped shader stages on WebGPU')
}

async function photo(page) {
  const data = await page.evaluate(async () => {
    const { tea: r, runtime } = window
    runtime.before(0, 0)
    r.resetHistory()
    r.draw(0, 0)
    const image = await r.renderStill({ maxSide: 445, samples: 4 })
    if (window.graphicsError(r)) throw Error('Drawing the Pool failed')
    return image.toDataURL()
  })
  const frame = sharp(Buffer.from(data.split(',')[1], 'base64'))
  const { width, height } = await frame.metadata()
  assert.equal(width, 445)
  assert.equal(height, 250)
  assert.ok((await frame.stats()).channels[1].stdev > 20, 'Empty Pool image')
  return frame.removeAlpha().resize(80, 45).raw().toBuffer()
}

function distance(a, b) {
  assert.equal(a.length, b.length)
  return a.reduce((total, x, i) => total + Math.abs(x - b[i]), 0) / a.length
}

// Simulate dragging an auto-output canvas between displays. Configure
// and read the real swap chain each time, overriding only the media query.
async function checkDisplays(extended) {
  const { page } = await pool('webgpu')
  const modes = await page.evaluate(async () => {
    const { tea: r } = window
    const range = r.gpu.range
    const output = []
    for (const matches of [false, true, false]) {
      Object.defineProperty(range, 'matches', { value: matches, configurable: true })
      range.dispatchEvent(new Event('change'))
      r.draw(0, 0)
      await r.gpu.device.queue.onSubmittedWorkDone()
      if (window.graphicsError(r)) throw Error('Display change failed')
      output.push(r.output)
    }
    window.runtime.dispose()
    return output
  })
  assert.deepEqual(modes, ['sdr', extended ? 'hdr' : 'sdr', 'sdr'])
  console.log('Auto presentation on simulated displays', modes)
  await page.close()
}

// Copy the actual swap-chain image before handing it to the compositor.
// This also tests extended output on SDR monitors and row padding.
async function measure(page, headroom) {
  return page.evaluate(async headroom => {
    const r = window.tea
    const { device } = r.gpu
    r.hdrHeadroom = headroom
    r.resetHistory()
    r.draw(0, 0)
    const ctx = r.gpu.getContext()
    const texture = ctx.getCurrentTexture()
    const { width, height, format } = texture
    const stride = Math.ceil((width * 8) / 256) * 256
    const buffer = device.createBuffer({
      size: stride * height,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })
    try {
      const enc = device.createCommandEncoder()
      enc.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: stride }, [width, height])
      device.queue.submit([enc.finish()])
      await buffer.mapAsync(GPUMapMode.READ)
      const image = new Uint16Array(buffer.getMappedRange())
      let bright = 0,
        invalid = 0,
        peak = 0
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const offset = (y * stride) / 2 + x * 4
          for (let i = 0; i < 3; i++) {
            const value = image[offset + i]
            if ((value & 0x7c00) === 0x7c00) invalid++
            if (value > 0x3c00 && value < 0x7c00) bright++
            if (value < 0x7c00) peak = Math.max(value, peak)
          }
        }
      // Positive half floats above one are normal values. Decode the
      // swap-chain peak and the extended sRGB transfer curve.
      const encodedPeak = (1 + (peak & 1023) / 1024) * 2 ** ((peak >> 10) - 15)
      const peakLinear = ((encodedPeak + 0.055) / 1.055) ** 2.4
      return { format, mode: ctx.getConfiguration().toneMapping.mode, bright, invalid, peakLinear }
    } finally {
      buffer.destroy()
    }
  }, headroom)
}

try {
  browser = await launch()
  const legacy = await pool('channels', 'missing')
  assert.equal(legacy.result[0], 'webgl2')
  assert.equal(legacy.result[1], 'sdr')
  const baseline = await photo(legacy.page)
  await checkEXR(legacy.page, baseline)
  await checkGlass(legacy.page)
  await legacy.page.close()
  const compact = await pool('compat')
  assert.deepEqual(compact.result, ['webgl2', 'sdr', false])
  assert.equal(await compact.page.evaluate(() => window.tea.canRenderEXR), false)
  await checkEXR(compact.page, baseline)
  const [download] = await Promise.all([compact.page.waitForEvent('download'), compact.page.keyboard.press('p')])
  assert.equal(download.suggestedFilename(), 'Tidewater-pool.jpg')
  assert.equal((await sharp(await download.path()).metadata()).format, 'jpeg')
  await compact.page.close()
  for (const reason of ['no-adapter', 'software', 'no-device']) {
    const declined = await pool('hdr', reason)
    assert.deepEqual(declined.result.slice(0, 2), ['webgl2', 'sdr'])
    await declined.page.close()
  }
  // Explicit WebGPU selection must never silently pass by drawing in GL.
  const strict = await browser.newPage()
  await strict.addInitScript(() =>
    Object.defineProperty(navigator, 'gpu', { value: { requestAdapter: async () => null } }),
  )
  await strict.goto(url + 'webgpu#pool')
  await strict.waitForFunction(() =>
    document.querySelector('output').textContent.includes('No suitable WebGPU adapter'),
  )
  assert.equal(await strict.evaluate(() => !!window.runtime), false)
  await strict.close()
  await checkFinishes(browser, server.resolvedUrls.local[0], 'webgl2')

  const probe = await browser.newPage()
  await probe.goto(server.resolvedUrls.local[0] + 'third-party.txt')
  const supported = await probe.evaluate(async () => {
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null)
    return adapter && [adapter.info?.vendor, adapter.info?.architecture, adapter.info?.isFallbackAdapter]
  })
  await probe.close()
  if (!supported && process.argv.includes('--if-supported')) {
    console.log('No WebGPU adapter. Tested WebGL 2 fallback only.')
  } else {
    assert.ok(supported, 'No WebGPU adapter for the strict WebGPU check')
    console.log('WebGPU adapter', supported)
    const { page, result } = await pool('webgpu&sdr&channels')
    assert.deepEqual(result, ['webgpu', 'sdr', true])
    await checkModules(page)
    const native = await photo(page)
    await checkEXR(page, native)
    const change = distance(baseline, native)
    console.log('Pool mean absolute difference per 8-bit channel', change.toFixed(2))
    assert.ok(change < 12, 'WebGPU and WebGL Pool photographs diverged')
    await checkCaustics(page)
    await checkMips(page)
    await checkMotion(page)
    await checkGlass(page)
    await page.evaluate(() => {
      const { tea, runtime } = window
      window.events = []
      runtime.onContext = lost => window.events.push(lost)
      tea.gpu.device.destroy()
    })
    await page.waitForFunction(() => window.events.length === 2)
    assert.deepEqual(await page.evaluate(() => window.events), [true, false])
    assert.ok(distance(native, await photo(page)) < 8, 'Pool changed during device recovery')
    await page.evaluate(async () => {
      const { tea: r, runtime } = window
      for (const tier of ['compact', 'balanced', 'high']) {
        runtime.choose(tier)
        r.draw(0, 0)
      }
      await r.gpu.device.queue.onSubmittedWorkDone()
      if (window.graphicsError(r)) throw Error('Quality switch failed')
      runtime.start()
    })
    await page.waitForFunction(() => window.runtime.time > 0.25)
    await page.addStyleTag({ content: 'body > :not(canvas), body::after { display:none !important }' })
    const canvas = sharp(await page.locator('canvas').screenshot({ path: '.work/pool-presentation.png' }))
    assert.ok((await canvas.stats()).channels[1].stdev > 18, 'Empty presentation')
    const presented = await canvas.removeAlpha().resize(80, 45).raw().toBuffer()
    const upsideDown = await canvas.flip().removeAlpha().resize(80, 45).raw().toBuffer()
    console.log(
      'Presentation difference, normal / flipped',
      distance(native, presented),
      distance(native, upsideDown),
    )
    assert.ok(
      distance(native, presented) < distance(native, upsideDown),
      'Presentation and still orientation differ',
    )
    await page.close()
    const hdr = await pool('webgpu&hdr')
    if (hdr.result[1] === 'hdr') {
      const measured = await measure(hdr.page, 4)
      console.log('Extended presentation', measured)
      assert.equal(measured.format, 'rgba16float')
      assert.equal(measured.mode, 'extended')
      assert.equal(measured.invalid, 0)
      assert.ok(measured.bright > 50, 'No signal above SDR white')
      assert.ok(measured.peakLinear > 1 && measured.peakLinear < 4.01, 'HDR exceeded configured headroom')
      const reduced = await measure(hdr.page, 1.5)
      assert.ok(reduced.peakLinear > 1 && reduced.peakLinear < 1.505, 'Reduced HDR headroom was ignored')
      assert.equal((await measure(hdr.page, 1)).bright, 0)
      assert.ok(distance(native, await photo(hdr.page)) < 8, 'HDR changed the SDR print')
    } else {
      console.log('Extended canvas unavailable. Checked SDR presentation instead.')
      assert.ok(distance(native, await photo(hdr.page)) < 8)
    }
    await hdr.page.evaluate(() => window.runtime.dispose())
    await hdr.page.close()
    await checkDisplays(hdr.result[1] === 'hdr')
    await checkFinishes(browser, server.resolvedUrls.local[0], 'webgpu')
    assert.deepEqual(issues, [])
  }
} finally {
  await browser?.close()
  await server.close()
}
