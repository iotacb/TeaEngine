/** Exercise the end user's ZIP, lockfile, pregenerated assets and keyboard input. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve, dirname } from 'node:path'
import { unzipSync } from 'fflate'
import { preview } from 'vite'
import { launch, watchGraphics } from './browser.mjs'

mkdirSync('.work/proof', { recursive: true })
const cwd = resolve('.work/check-starter')
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const sdk = `tea-engine-core-${version}.tgz`
const zip = 'TeaEngine-starter.zip'
const sums = readFileSync('release/SHA256SUMS.txt', 'utf8').trim().split(/\r?\n/)
assert.equal(sums.length, 2)
function releaseFile(name) {
  const bytes = readFileSync('release/' + name)
  const sha = createHash('sha256').update(bytes).digest('hex')
  assert.ok(sums.includes(sha + '  ' + name), 'Stale release checksum for ' + name)
  return bytes
}
const entries = unzipSync(releaseFile(zip))
const pin = JSON.parse(new TextDecoder().decode(entries['package.json'])).dependencies['@tea-engine/core']
assert.match(pin, /^file:\.\/vendor\/[\w.-]+\.tgz$/)
assert.ok(releaseFile(sdk).equals(entries[pin.slice('file:./'.length)]), 'Starter and release SDK differ')
for (const file of [
  'AGENTS.md',
  'docs/engine.md',
  'docs/gameplay.md',
  'docs/relay.md',
  'docs/water.md',
  'docs/cloth.md',
  'docs/finishes.md',
])
  assert.ok(entries[file], 'Missing starter documentation ' + file)
assert.ok(entries['public/third-party.txt'])
assert.ok(readFileSync('assets/TeaEngine-favicon.svg').equals(entries['public/assets/TeaEngine-favicon.svg']))
assert.ok(entries['public/sun-court/world.tea'])
assert.ok(entries['public/sun-court/lighting.json'])
assert.equal(JSON.parse(new TextDecoder().decode(entries['public/sun-court/lighting.json'])).directional, true)
for (const [file, data] of Object.entries(entries)) {
  assert.match(file, /^(?:[\w.-]+\/)*[\w.-]+$/)
  assert.ok(!file.split('/').includes('..'))
  const target = resolve(cwd, file)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, data)
}
for (const command of [
  ['ci', '--ignore-scripts', '--no-fund', '--no-audit'],
  ['run', 'build'],
]) {
  execFileSync(process.execPath, [process.env.npm_execpath, ...command], { cwd, stdio: 'inherit' })
}
assert.ok(existsSync(resolve(cwd, 'node_modules/@tea-engine/core/lib/index.mjs')))
for (const file of ['gameplay.md', 'relay.md', 'water.md', 'cloth.md']) {
  const installed = readFileSync(resolve(cwd, 'node_modules/@tea-engine/core', file))
  assert.ok(installed.equals(entries['docs/' + file]), 'SDK and starter disagree on ' + file)
}
const server = await preview({
  configFile: false,
  root: cwd,
  preview: { host: '127.0.0.1', port: 0, open: false },
  logLevel: 'error',
})
const browser = await launch()
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  const issues = []
  page.setDefaultTimeout(20000)
  await watchGraphics(page)
  page.on('pageerror', e => issues.push(e.message))
  page.on('console', m => {
    if (m.type() === 'error') issues.push(m.location().url + ' ' + m.text())
  })
  await page.goto(server.resolvedUrls.local[0] + '?inspect')
  await page.waitForFunction(() => window.runtime?.renderer.stats.calls > 3)
  await page.waitForTimeout(500)
  await page.screenshot({ path: '.work/proof/starter.png' })
  assert.equal(await page.evaluate(() => window.runtime.renderer.actors.count), 3)
  const score = () => page.locator('output').innerText()
  assert.match(await score(), /0 \/ 3/)
  const walk = async (key, axis, threshold, sign) => {
    await page.keyboard.down(key)
    await page.waitForFunction(
      ([axis, threshold, sign]) => window.player[axis] * sign >= threshold * sign,
      [axis, threshold, sign],
    )
    await page.keyboard.up(key)
  }
  await page.keyboard.down('Shift')
  await walk('w', 'z', -0.25, -1)
  await walk('a', 'x', -1.9, -1)
  assert.match(await score(), /1 \/ 3/)
  await walk('d', 'x', 1.9, 1)
  assert.match(await score(), /2 \/ 3/)
  await walk('a', 'x', 0.3, -1)
  await walk('w', 'z', -4.68, -1)
  await page.keyboard.up('Shift')
  assert.match(await score(), /All three/)
  await page.screenshot({ path: '.work/proof/starter-finish.png' })
  await page.click('button')
  await page.waitForFunction(() => window.player.z > 5.6)
  assert.match(await score(), /0 \/ 3/)
  console.log('Standalone ZIP installed, built, won and reset.')
  await page.goto(server.resolvedUrls.local[0] + 'lab.html?inspect')
  await page.waitForSelector('#pass')
  await page.getByRole('img', { name: 'TeaEngine' }).evaluate(logo => logo.decode())
  assert.equal(await page.evaluate(() => window.tea.actors.count), 3)
  assert.equal(await page.evaluate(() => window.tea.look.contrast), 1.24)
  await page.selectOption('#scene', 'West chime')
  await page.click('#adjust')
  await page.locator('#look-gi').fill('0.5')
  assert.equal(await page.evaluate(() => window.tea.look.gi), 0.5)
  await page.click('#preview-original')
  assert.equal(await page.evaluate(() => window.tea.look.gi), 0.93)
  await page.click('#close-editor')
  assert.equal(await page.evaluate(() => window.tea.look.gi), 0.5)
  await page.screenshot({ path: '.work/proof/starter-lab.png' })
  assert.deepEqual(issues, [])
  console.log('The standalone inspector loaded its own actors and preset and applied a new grade.')
} finally {
  await browser.close()
  await server.close()
}
