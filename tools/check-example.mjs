import { preview } from 'vite'
import { launch, watchGraphics } from './browser.mjs'
import { checkDrift } from './check-drift.mjs'
import assert from 'node:assert/strict'
import sharp from 'sharp'

const server = await preview({
  configFile: false,
  preview: { host: '127.0.0.1', port: 0, open: false },
  logLevel: 'error',
})
let browser
try {
  browser = await launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  const issues = []
  await watchGraphics(page)
  page.on('pageerror', e => issues.push(e.message))
  page.on('response', r => {
    if (r.status() >= 400) issues.push([r.status(), r.url()])
  })
  page.on('console', m => {
    if (m.type() === 'error') issues.push(m.text())
  })
  const url = server.resolvedUrls.local[0]
  await page.goto(url + '?inspect')
  await page.waitForFunction(() => window.tea?.stats.calls > 1)
  assert.equal(await page.evaluate(() => window.tea.actors.count), 3)
  const z = await page.evaluate(() => window.tea.camera.position.z)
  await page.keyboard.down('w')
  await page.waitForFunction(start => window.tea.camera.position.z < start - 0.1, z)
  await page.keyboard.up('w')
  await page.click('#gi')
  assert.equal(await page.evaluate(() => window.tea.look.gi), 0)
  await page.click('#day')
  assert.equal(await page.getAttribute('#day', 'aria-pressed'), 'true')
  await page.click('#weather')
  await page.waitForFunction(() => window.tea.environment.weather.preset === 'cloudy')
  await page.goto(url + 'minimal.html')
  await page.getByText('One day every minute').waitFor()
  await page.waitForFunction(() => document.querySelector('canvas').width > 300)
  const { channels } = await sharp(await page.locator('canvas').screenshot()).stats()
  assert.ok(channels[0].stdev > 5, 'Minimal scene rendered a flat image')
  await page.goto(url + 'water.html?inspect')
  await page.waitForFunction(() => window.tea?.water.surfaces.size === 3 && window.runtime.time > 0.3)
  const breakingBow = () => {
    const sea = [...window.tea.water.surfaces].find(s => s.ocean)
    if (!sea?.spray?.count) return false
    // Sample at the moving bow. Propeller wash alone must not pass.
    const { x, z } = window.boat.position
    const s = Math.sin(window.boat.rotation.y),
      c = Math.cos(window.boat.rotation.y)
    return [-0.65, 0, 0.65].some(side => sea.foamAt(x - s * 2.85 + c * side, z - c * 2.85 - s * side) > 0.16)
  }
  await page.waitForFunction(breakingBow)
  await page.keyboard.down('d')
  await page.waitForFunction(() => document.getElementById('pilot').getAttribute('aria-pressed') === 'false')
  await page.keyboard.up('d')
  await page.getByRole('button', { name: 'Sea', exact: true }).click()
  assert.ok(await page.evaluate(() => [...window.tea.water.surfaces].find(s => s.ocean).swell < 0.2))
  await page.waitForFunction(breakingBow)
  await page.keyboard.press('3')
  await page.waitForFunction(() => {
    const [lake] = window.tea.water.surfaces
    const spring = lake.falls[0]
    return spring?.delivered > 0 && spring.collisions > 0 && lake.cells.some((v, i) => i % 4 === 2 && v > 0.1)
  })
  assert.ok(
    await page.evaluate(() => {
      const [lake] = window.tea.water.surfaces
      const [fall] = lake.falls
      const p = fall.particles
      for (let i = 0; i < fall.count * 8; i += 8) if (p[i + 1] < fall.bed(p[i], p[i + 2])) return false
      return (
        lake.falls.length === 1 &&
        fall.volume > 0 &&
        Math.abs(fall.emitted - fall.volume - fall.escaped - fall.delivered) < 1e-6
      )
    }),
    'Water from the single mountain spring remains above the cooked rock mesh and is accounted for',
  )
  await page.click('#source')
  const before = await page.evaluate(() => {
    const [lake] = window.tea.water.surfaces
    const [f] = lake.falls
    return [f.emitted, f.delivered, f.volume]
  })
  await page.waitForFunction(([supply, arrived, volume]) => {
    const [lake] = window.tea.water.surfaces
    const [f] = lake.falls
    return f.flow === 0 && f.emitted === supply && f.delivered > arrived && f.volume < volume * 0.85
  }, before)
  await page.click('#source')
  await page.waitForFunction(supply => [...window.tea.water.surfaces][0].falls[0].emitted > supply, before[0])
  await page.keyboard.down('w')
  await page.waitForFunction(() => window.walker.z > -5.4)
  await page.keyboard.up('w')
  assert.ok(
    await page.evaluate(() => {
      const lake = [...window.tea.water.surfaces].at(-1)
      const { x, y, z } = window.walker
      return y < lake.level && lake.foamAt(x, z) > 0
    }),
    'Wading across the lake shore should leave a wake',
  )
  await page.keyboard.down('s')
  await page.waitForFunction(() => window.walker.z < -8.2)
  await page.keyboard.up('s')
  await page.keyboard.press('6')
  await page.waitForFunction(() => {
    const sea = [...window.tea.water.surfaces].find(s => s.seabed)
    if (!sea || sea.time < 0.4) return false
    // The breaker must leave a mark at points that have already emerged.
    return sea.lastWash.some((stamp, i) => {
      if (stamp < 0 || sea.time - stamp < 0.2 || sea.time - stamp > 1.5) return false
      return !sea.contains(sea.minX + (i % sea.columns) * sea.dx, sea.minZ + Math.floor(i / sea.columns) * sea.dz)
    })
  })
  await page.keyboard.down('w')
  await page.waitForFunction(() => window.walker.z < 22)
  await page.keyboard.up('w')
  assert.ok(
    await page.evaluate(() => {
      const sea = [...window.tea.water.surfaces].find(s => s.ocean)
      const { x, z } = window.walker
      return sea.contains(x, z) && !sea.contains(x, 33) && sea.foamAt(x, z) > 0
    }),
    'Walking into the surf creates a wake while the dunes stay dry',
  )
  await page.keyboard.press('4')
  await page.waitForFunction(() => window.tea.water.surfaces.size === 3)
  await page.mouse.click(640, 360)
  await page.waitForFunction(
    () => [...window.tea.water.surfaces].find(s => s.depth < 0.05).foamAt(16.46, 1.28) > 0.1,
  )
  await page.keyboard.press('5')
  await page.keyboard.down('w')
  await page.waitForFunction(() => window.walker.z < 3)
  await page.keyboard.up('w')
  assert.ok(await page.evaluate(() => [...window.tea.water.surfaces].find(s => s.falls.length).foamAt(24, 3.4) > 0))
  await page.click('#rain')
  await page.waitForFunction(() => window.tea.environment.weather.rain > 0.3)
  const still = await page.evaluate(async () => {
    const { runtime, tea } = window
    runtime.stop()
    const surface = [...tea.water.surfaces][0],
      before = surface.time
    const photo = await tea.renderStill({ maxSide: 640, samples: 4 })
    for (const body of tea.water.surfaces) tea.water.remove(body)
    tea.draw(runtime.time, 0)
    return [photo.width, surface.time === before, window.graphicsError(tea)]
  })
  assert.deepEqual(still, [640, true, 0])
  const touch = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  await watchGraphics(touch)
  touch.on('pageerror', e => issues.push(e.message))
  touch.on('console', m => {
    if (m.type() === 'error') issues.push(m.text())
  })
  await touch.goto(url + 'water.html?inspect&compat#waterfall')
  await touch.waitForFunction(() => window.runtime?.time > 0.3)
  await touch.touchscreen.tap(195, 628)
  await touch.waitForFunction(() => {
    const lake = [...window.tea.water.surfaces].at(-1)
    // Sample the middle of the lake, clear of the incoming rapids.
    for (let z = -2; z < 2; z += 0.1) if (lake.foamAt(-52.9, z) > 0.1) return true
    return false
  })
  await touch.getByRole('button', { name: 'Pool', exact: true }).tap()
  await touch.touchscreen.tap(205, 500)
  await touch.waitForFunction(() => [...window.tea.water.surfaces].find(s => s.falls.length).foamAt(24, 2.45) > 0.1)
  await touch.getByRole('button', { name: 'Shore', exact: true }).tap()
  await touch.waitForFunction(() => [...window.tea.water.surfaces].some(s => s.seabed && s.time > 0.2))
  await touch.getByRole('button', { name: 'Ocean', exact: true }).tap()
  await touch.waitForFunction(breakingBow)
  assert.deepEqual(await touch.evaluate(() => [window.tea.floatHDR, window.graphicsError(window.tea)]), [false, 0])
  await checkDrift(page, touch)
  await touch.close()
  assert.deepEqual(issues, [])
  console.log(
    'Verified Meridian, the minimal scene and all seven Tidewater views, including cloth, touch and stills.',
  )
} finally {
  await browser?.close()
  await server.close()
}
