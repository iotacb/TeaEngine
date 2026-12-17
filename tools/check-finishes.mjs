import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { watchGraphics } from './browser.mjs'

// The still is read from the renderer, so the controls cannot make a
// broken material pass by merely changing the DOM over the canvas.
async function shot(page, pose) {
  const data = await page.evaluate(async pose => {
    const r = window.tea
    r.camera.position.fromArray(pose)
    r.camera.lookAt(...pose.slice(3))
    r.resetHistory()
    r.draw(0.9, 0)
    const photo = await r.renderStill({ maxSide: 448, samples: 1 })
    if (window.graphicsError(r)) throw Error('Graphics error while editing finishes')
    return photo.toDataURL()
  }, pose)
  return sharp(Buffer.from(data.split(',')[1], 'base64'))
    .removeAlpha()
    .raw()
    .toBuffer()
}

async function checkFloats(page) {
  // Use the ordinary game commands, then control dt for the wave test.
  await page.keyboard.press('r')
  const result = await page.evaluate(() => {
    const { tea, walker, runtime } = window
    const pool = [...tea.water.surfaces][0]
    const items = tea.actors.root.children.filter(a => a.visible && !['ivory', 'coral'].includes(a.name))
    const toys = ['whale', 'crocodile', 'crystal'].map(name => {
      const { position, rotation } = items.find(a => a.name === name)
      return { name, x: position.x, z: position.z, yaw: rotation.y }
    })
    const float = items.find(a => a.name === 'mint')
    const start = float.position.clone()
    walker.place({ x: start.x - 0.24, y: 0, z: start.z, pitch: 0, yaw: 0 })
    for (let i = 0; i < 42; i++) {
      runtime.before(0.04 * i, 0.04)
      tea.water.advance(0.04)
    }
    const moved = float.position.distanceTo(start)
    const valid = items.every(
      a =>
        a.position.toArray().every(Number.isFinite) && Math.abs(a.position.x) > 0.34 && Math.abs(a.position.z) < 9,
    )
    return { moved, valid, count: items.length, volumes: pool.volumes.length, toys }
  })
  assert.equal(result.volumes, 0)
  assert.equal(result.count, 16)
  assert.ok(result.valid && result.moved > 0.1, 'Floating vinyl did not respond to the swimmer')
  // Push across the nose, away from the animal's centre. Compare with
  // the same wave sequence without a swimmer to exclude ordinary drift.
  for (const toy of result.toys) {
    const simulate = async push => {
      await page.keyboard.press('r')
      return page.evaluate(
        ({ toy, push }) => {
          const { tea, runtime, walker } = window
          const actor = tea.actors.root.children.find(a => a.name === toy.name)
          const p = actor.position
          if (p.x !== toy.x || p.z !== toy.z || actor.rotation.y !== toy.yaw)
            throw Error('Reset failed for ' + toy.name)
          if (push) {
            const reach = toy.name === 'crystal' ? 0 : 0.74
            const c = Math.cos(toy.yaw),
              s = Math.sin(toy.yaw)
            walker.place({ x: p.x + s * reach + 0.31 * c, z: p.z + c * reach - 0.31 * s, y: 0, pitch: 0, yaw: 0 })
          }
          for (let i = 0; i < 32; i++) {
            runtime.before(i / 30, 1 / 30)
            tea.water.advance(1 / 30)
          }
          return [p.x, p.z, actor.rotation.y]
        },
        { toy, push },
      )
    }
    const [x, z, yaw] = await simulate(false)
    const [px, pz, angle] = await simulate(true)
    assert.ok(Math.hypot(px - x, pz - z) > 0.12, toy.name + ' did not move on contact')
    if (toy.name !== 'crystal') assert.ok(Math.abs(angle - yaw) > 0.08, toy.name + ' did not turn on contact')
  }
  // A spring by itself lets a moving swimmer enter the whale. Check the
  // surface approach, then make sure a dive can take us under its belly.
  await page.keyboard.press('r')
  await page.evaluate(() => {
    const p = window.tea.actors.root.children.find(a => a.name === 'whale').position
    window.walker.place({ x: p.x, y: 0, z: p.z + 1.23, yaw: 0, pitch: 0 })
  })
  await page.keyboard.down('w')
  const approach = await page.evaluate(() => {
    const { walker, tea, runtime } = window
    const p = tea.actors.root.children.find(a => a.name === 'whale').position
    const start = walker.z
    let nearest = Infinity
    for (let i = 0; i < 40; i++) {
      runtime.before(i / 30, 1 / 30)
      tea.water.advance(1 / 30)
      nearest = Math.min(nearest, Math.hypot(walker.x - p.x, walker.z - p.z))
    }
    return { travel: start - walker.z, nearest }
  })
  await page.keyboard.up('w')
  assert.ok(approach.travel > 1 && approach.nearest > 0.56, 'Swimmer entered the whale')
  await page.keyboard.press('r')
  await page.keyboard.press('f')
  const dive = await page.evaluate(() => {
    const { walker, tea, runtime } = window
    const p = tea.actors.root.children.find(a => a.name === 'whale').position
    for (let i = 0; i < 58; i++) {
      if (i === 48) walker.place({ x: p.x, z: p.z, y: 0, yaw: 0, pitch: 0 })
      runtime.before(i / 30, 1 / 30)
      tea.water.advance(1 / 30)
    }
    return { y: tea.camera.position.y, distance: Math.hypot(walker.x - p.x, walker.z - p.z) }
  })
  assert.ok(dive.y < -1 && dive.distance < 0.1, 'Diving beneath the whale pushed it away')
  await page.keyboard.press('f')
  await page.keyboard.press('r')
  await page.keyboard.press('g')
  assert.ok(await page.evaluate(() => [...window.tea.water.surfaces][0].volumes.length > 1))
  await page.keyboard.press('r')
  assert.ok(await page.evaluate(() => [...window.tea.water.surfaces][0].volumes.length === 0))
  const count = await page.evaluate(() => window.tea.actors.count)
  await page.getByRole('button', { name: 'Floating toys' }).click()
  assert.equal(await page.evaluate(() => window.tea.actors.count), count - result.count)
  await page.keyboard.press('t')
  assert.equal(await page.evaluate(() => window.tea.actors.count), count)
}

export async function checkFinishes(browser, url, backend, setup) {
  const page = await browser.newPage({ viewport: { width: 1080, height: 710 } })
  const issues = []
  page.on('pageerror', err => issues.push(err.message))
  page.on('console', m => {
    if (m.type() === 'error' || /texture units/.test(m.text())) issues.push(m.text())
  })
  await watchGraphics(page)
  if (setup) await setup(page)
  else if (backend === 'webgl2') {
    // Exercise the full 16-texture fragment budget alongside live finishes.
    await page.route('**/drift/world.json', async route => {
      const response = await route.fetch()
      const world = await response.json()
      const [room] = world.config.reflections
      world.config.reflections = [room, room, room]
      await route.fulfill({ response, json: world })
    })
  }
  await page.goto(
    url + 'water.html?inspect&materials&floats&' + (backend === 'webgpu' ? 'webgpu' : 'webgl') + '&sdr#drift',
  )
  await page.waitForFunction(() => window.runtime?.time > 0.05)
  const panel = page.locator('.tea-finishes')
  const select = panel.getByRole('combobox', { name: 'Material' })
  await select.waitFor()
  assert.equal(await select.inputValue(), 'Deck')
  assert.equal(await page.evaluate(() => window.tea.backend), backend)
  const authored = await page.evaluate(() => {
    window.runtime.stop()
    return window.tea.finishes.get('Deck')
  })
  await checkFloats(page)
  if (backend === 'webgpu') {
    const pose = [5.55, 1.32, 6.52, 7.77, 0.26, 3.8]
    const before = await page.evaluate(() => {
      const r = window.tea
      const settings = [r.screenBounce, r.look.autoExposure]
      r.look.autoExposure = 0
      r.screenBounce = 0
      return settings
    })
    await shot(page, pose)
    const unlit = await shot(page, pose)
    await page.evaluate(() => (window.tea.screenBounce = 2))
    const lit = await shot(page, pose)
    const changed = lit.reduce((sum, c, i) => sum + Number(c > unlit[i] + 2), 0)
    console.log('Diffuse bounce at the locker wall', changed)
    assert.ok(changed > 200, 'Screen-space bounce did not illuminate adjacent geometry')
    await page.evaluate(([bounce, exposure]) => {
      window.tea.screenBounce = bounce
      window.tea.look.autoExposure = exposure
    }, before)
  }
  const compare = async (name, pose, group, values) => {
    await select.selectOption(name)
    await panel.getByRole('button', { name: group, exact: true }).click()
    const before = await shot(page, pose)
    for (const [key, value] of Object.entries(values)) {
      await panel
        .locator('#finish-' + key)
        .fill(key === 'tint' ? '#' + value.toString(16).padStart(6, '0') : String(value))
    }
    const finish = await page.evaluate(n => window.tea.finishes.get(n), name)
    for (const [key, value] of Object.entries(values)) assert.equal(finish[key], value)
    const after = await shot(page, pose)
    const changed = before.reduce((n, x, i) => n + Number(Math.abs(x - after[i]) > 8), 0)
    assert.ok(changed > 250, name + ' edits did not reach the image (' + changed + ' channels)')
    console.log(backend, name, 'changed channels', changed)
  }
  await compare('Deck', [5.34, 1.35, 7.36, 5.62, 0, 3.8], 'Wetness', {
    wetness: 0.93,
    puddles: 1,
    wetDarkening: 0.47,
  })
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByRole('button', { name: 'Save JSON' }).click(),
  ])
  const preset = JSON.parse(await readFile(await file.path(), 'utf8'))
  assert.equal(preset.name, 'Deck')
  assert.equal(preset.wetness, 0.93)
  await panel.getByRole('button', { name: 'Reset' }).click()
  assert.deepEqual(await page.evaluate(() => window.tea.finishes.get('Deck')), authored)
  await page.evaluate(() => window.tea.finishes.set('Deck', { tint: 0x00ffff }))
  const importer = panel.locator('input[type=file]')
  const load = value =>
    importer.setInputFiles({
      name: 'deck.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(value)),
    })
  await load(preset)
  await page.waitForFunction(() => window.tea.finishes.get('Deck').wetness === 0.93)
  assert.deepEqual(await page.evaluate(() => window.tea.finishes.get('Deck')), preset)
  await load({ ...preset, tint: 0xff4477, roughnessScale: 14 })
  await panel.getByText(/roughnessScale must be/).waitFor()
  assert.deepEqual(await page.evaluate(() => window.tea.finishes.get('Deck')), preset)
  await panel.getByRole('button', { name: 'Reset' }).click()
  await compare('Handrails', [5.05, 1.24, 6.96, 4.14, 0.47, 5.83], 'Surface', {
    tint: 0xf1a556,
    metalness: 0,
    roughnessScale: 3.85,
  })
  await compare('Clear vinyl', [3.38, 1.31, 8.64, 2.86, 0.04, 7.61], 'Glass', {
    transmission: 0.23,
    tint: 0x94eaef,
  })
  await compare('Glazing', [-5.58, 1.64, 6.51, -8.6, 1.9, 1.83], 'Glass', {
    tint: 0x93d8fa,
    frost: 0.85,
    transmission: 0.69,
    thickness: 0.12,
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await panel.locator('#finish-frost').scrollIntoViewIfNeeded()
  const bounds = await panel.boundingBox()
  assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 391 && bounds.y + bounds.height <= 845)
  await page.keyboard.press('Escape')
  await page.keyboard.press('m')
  assert.ok(await panel.locator('details').evaluate(node => node.open))
  await page.keyboard.press('m')
  assert.ok(await panel.locator('details').evaluate(node => !node.open))
  await page.evaluate(() => (location.hash = 'pool'))
  await page.waitForFunction(() => window.tea?.finishes.names.includes('Basin') && window.runtime.time > 0.03)
  assert.equal(await panel.count(), 1)
  assert.equal(await select.inputValue(), 'Deck')
  assert.equal(await page.evaluate(() => window.graphicsError(window.tea)), 0)
  assert.deepEqual(issues, [])
  await page.close()
}
