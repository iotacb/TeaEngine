import { preview } from 'vite'
import { launch } from './browser.mjs'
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
  assert.deepEqual(issues, [])
  console.log('Verified Meridian walking, lighting and weather, and the minimal scene.')
} finally {
  await browser?.close()
  await server.close()
}
