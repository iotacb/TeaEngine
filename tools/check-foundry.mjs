import { preview } from 'vite'
import { launch, watchGraphics } from './browser.mjs'
import sharp from 'sharp'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'

const server = await preview({
  configFile: false,
  preview: { host: '127.0.0.1', port: 0, open: false },
  logLevel: 'error',
})
const issues = []
let browser
try {
  browser = await launch()
  mkdirSync('.work/foundry-check', { recursive: true })
  for (const compact of [false, true]) {
    const page = await browser.newPage({
      viewport: compact ? { width: 715, height: 463 } : { width: 1216, height: 748 },
      hasTouch: compact,
    })
    await watchGraphics(page)
    page.on('pageerror', e => {
      issues.push(e.message)
      console.error(e.message)
    })
    page.on('response', r => {
      if (r.status() >= 400) issues.push([r.status(), r.url()])
    })
    page.on('console', m => {
      if (m.type() === 'error' || /WebGL.*(INVALID|error|failed)/i.test(m.text())) {
        issues.push(m.text())
        console.error(m.text().slice(-2400))
      }
    })
    await page.goto(server.resolvedUrls.local[0] + 'foundry.html?inspect' + (compact ? '&compact&compat' : ''))
    await page.waitForFunction(() => window.runtime?.time > 0.28)
    const capture = async name => {
      const shot = await page.screenshot({
        path: '.work/foundry-check/' + name + '.jpg',
        quality: 94,
        type: 'jpeg',
      })
      const stats = await sharp(shot).extract({ left: 145, top: 98, width: 398, height: 199 }).stats()
      assert.ok(
        stats.channels.some(c => c.stdev > 13),
        'Flat image in ' + name,
      )
    }
    await capture(compact ? 'phone' : 'west')
    assert.equal(issues.length, 0, JSON.stringify(issues).slice(0, 2000))
    const initial = await page.evaluate(() => window.film.litres)
    if (compact) await page.tap('#pour')
    else await page.click('#pour')
    await page.waitForFunction(v => window.film.litres > v + 12, initial)
    if (!compact) {
      await page.keyboard.press('2')
      await page.waitForFunction(() => window.walker.x === -1.84)
      await capture('valve')
      await page.keyboard.press('3')
      await page.waitForFunction(() => window.walker.z < -6)
      await capture('tile')
      await page.keyboard.press('1')
      for (const id of ['relief', 'temporal', 'sensor', 'reflection', 'steam']) await page.click('#' + id)
      assert.deepEqual(
        await page.evaluate(() => [
          window.tea.directionality,
          window.tea.temporalDetail,
          window.tea.sensor.enabled,
          window.tea.reflectionMix,
        ]),
        [0, false, false, 0],
      )
      await capture('off')
      for (const id of ['relief', 'temporal', 'sensor', 'reflection', 'steam']) await page.click('#' + id)
      await page.evaluate(async () => {
        await window.tea.setWeather('rain', 0)
        window.tea.setQuality('high')
      })
      await page.waitForFunction(() => window.tea.environment.shelter)
      await capture('cover')
      await page.evaluate(() => {
        window.tea.mist()
        window.tea.water.wetFloor()
        window.tea.invalidate()
      })
      await capture('removed')
    }
    console.log(
      compact ? 'compact' : 'desktop',
      await page.evaluate(() => ({
        calls: window.tea.stats.calls,
        backend: window.tea.backend,
        errors: window.graphicsError(window.tea),
        size: window.tea.content.lighting.lightmap.image.height,
      })),
    )
    assert.equal(await page.evaluate(() => window.graphicsError(window.tea)), 0)
    await page.close()
  }
  assert.deepEqual(issues, [])
} finally {
  await browser?.close()
  await server.close()
}
