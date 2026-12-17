/** Compile and open the examples from the bundled guides.
 * Run after test:starter so the project has its local dependencies. */
import { readFileSync, writeFileSync, mkdirSync, cpSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { preview } from 'vite'
import { launch } from './browser.mjs'
import sharp from 'sharp'
import assert from 'node:assert/strict'
const project = resolve('.work/check-starter')
const cwd = join(project, 'guide')
mkdirSync(cwd, { recursive: true })
const guide = readFileSync(join(project, 'node_modules/@tea-engine/core/README.md'), 'utf8')
const blocks = [...guide.matchAll(/^```(ts|html)\r?\n([\s\S]*?)^```/gm)]
assert.deepEqual(
  blocks.map(b => b[1]),
  ['ts', 'html', 'ts', 'ts'],
)
for (const [i, name] of ['room.ts', 'index.html', 'main.ts', 'lab.ts'].entries())
  writeFileSync(join(cwd, name), blocks[i][2])
writeFileSync(
  join(cwd, 'lab.html'),
  blocks[1][2].replace(/<body>[\s\S]*?<\/body>/, '<body><script type="module" src="./lab.ts"></script></body>'),
)
for (const part of ['tsconfig.json', 'vite.config.ts']) cpSync(join(project, part), join(cwd, part))
writeFileSync(
  join(cwd, 'package.json'),
  JSON.stringify({
    private: true,
    type: 'module',
    scripts: {
      build: 'tsc --noEmit && tsx room.ts && tea-bake atrium && vite build',
      dusk: 'tsc --noEmit && tsx room.ts && tea-bake atrium --sky=dusk && vite build',
    },
  }),
)
function build(step) {
  execFileSync(process.execPath, [process.env.npm_execpath, 'run', step], { cwd, stdio: 'inherit' })
}
build('build')
const server = await preview({
  configFile: false,
  root: cwd,
  preview: { host: '127.0.0.1', port: 0, open: false },
  logLevel: 'error',
})
const browser = await launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  const issues = []
  page.on('pageerror', err => issues.push(err.message))
  page.on('console', m => {
    if (/WebGL|shader error/i.test(m.text()) && m.type() === 'error') issues.push(m.text())
  })
  await page.goto(server.resolvedUrls.local[0])
  await page.waitForFunction(() => document.querySelector('canvas').width > 1000)
  await page.waitForTimeout(720)
  const frame = await page.screenshot({ path: '.work/proof/atrium.png' })
  assert.deepEqual(issues, [])
  assert.ok((await sharp(frame).stats()).channels[1].stdev > 22)
  console.log('The guide builds and renders as written.')
  // Test the optional lighting property in the same example, retaining
  // the primary bake and exercising the single-state compiler flag.
  const optional = guide.match(/^```js\r?\n([\s\S]*?)^```/m)
  assert.ok(optional)
  const props = optional[1].trim()
  writeFileSync(join(cwd, 'room.ts'), blocks[0][2].replace('new World({', 'new World({\n' + props + ','))
  writeFileSync(
    join(cwd, 'main.ts'),
    blocks[2][2] +
      `
    await r.setSky('dusk')
    document.body.dataset.sky = r.sky
  `,
  )
  build('dusk')
  await page.reload()
  await page.waitForSelector('body[data-sky="dusk"]')
  await page.waitForTimeout(500)
  const dusk = await page.screenshot({ path: '.work/proof/atrium-dusk.png' })
  assert.deepEqual(issues, [])
  assert.ok((await sharp(dusk).stats()).channels[1].stdev > 10)
  assert.ok(!frame.equals(dusk))
  console.log('Optional guide lighting compiles and switches to dusk.')
  await page.goto(server.resolvedUrls.local[0] + 'lab.html?inspect')
  await page.waitForSelector('#pass')
  assert.equal(await page.evaluate(() => window.tea.actors.count), 1)
  await page.selectOption('#sky', 'dusk')
  await page.waitForFunction(() => window.tea.sky === 'dusk')
  await page.click('#adjust')
  await page.waitForSelector('#editor')
  assert.deepEqual(issues, [])
  console.log('The inspector snippet runs with the halo and both lighting states.')
  const weather = await page.evaluate(async () => {
    const r = window.tea
    await r.setTime(23.9)
    await r.setDayCycle(60)
    await r.setWeather('rain', 0)
    return [r.environment.clock.daySeconds, r.environment.weather.rain, !!r.environment.shelter]
  })
  assert.deepEqual(weather, [60, 0.63, true])
  await page.waitForFunction(() => window.tea.environment.clock.hour < 3)
  assert.deepEqual(issues, [])
  console.log('The packaged engine carried a rainy day through midnight.')

  // Build exactly the Markdown examples in a copy of the user's starter.
  const relay = join(project, 'relay')
  mkdirSync(relay, { recursive: true })
  for (const file of [
    'package.json',
    'tsconfig.json',
    'vite.config.ts',
    'index.html',
    'sun-court-look.json',
    'public',
  ])
    cpSync(join(project, file), join(relay, file), { recursive: true })
  const tutorial = readFileSync(join(project, 'docs/relay.md'), 'utf8')
  const sources = [...tutorial.matchAll(/^```ts\r?\n([\s\S]*?)^```/gm)]
  const names = ['relay.ts', 'relay.test.ts', 'main.ts']
  assert.equal(sources.length, names.length)
  names.forEach((name, i) => writeFileSync(join(relay, name), sources[i][1]))

  // Use the starter's second Vite entry for the water walkthrough. Keep the
  // original Sun Court controls, footstep events and restart logic intact.
  const water = readFileSync(join(project, 'docs/water.md'), 'utf8')
  const steps = [...water.matchAll(/^```ts\r?\n([\s\S]*?)^```/gm)].map(match => match[1])
  assert.equal(steps.length, 7)
  const [puddle, wading, ...recipes] = steps
  const lift = recipes.find(code => code.includes('const basin = r.water.add('))
  assert.ok(lift)
  const cloth = readFileSync(join(project, 'docs/cloth.md'), 'utf8')
  const panels = [...cloth.matchAll(/^```ts\r?\n([\s\S]*?)^```/gm)].map(match => match[1])
  assert.equal(panels.length, 4)
  writeFileSync(join(relay, 'cloth.ts'), panels.join('\n'))
  const starter = readFileSync(join(project, 'main.ts'), 'utf8')
  assert.ok(starter.includes('player.update(dt, command)') && starter.includes('runtime.start()'))
  writeFileSync(
    join(relay, 'water.ts'),
    "import { hangCurtain } from './cloth'\n" +
      starter
        .replace('player.update(dt, command)', wading)
        .replace(
          'runtime.start()',
          puddle +
            '\nObject.assign(window,{ curtain: hangCurtain(r, player), lift: () => {\n' +
            lift +
            '\nreturn { basin, deck, restoreGravity } } })\nruntime.start()',
        ),
  )
  writeFileSync(
    join(relay, 'lab.html'),
    readFileSync(join(project, 'index.html'), 'utf8').replace('./main.ts', './water.ts'),
  )
  writeFileSync(
    join(relay, 'water-recipes.ts'),
    "import type { TeaRenderer } from '@tea-engine/core'\ndeclare const r: TeaRenderer\n" + recipes.join('\n'),
  )

  // The playbook contains typed fragments for the existing author and player.
  // Compile them together against the public package without bundling Node modules.
  const playbook = readFileSync(join(project, 'docs/gameplay.md'), 'utf8')
  const fragments = [...playbook.matchAll(/^```ts\r?\n([\s\S]*?)^```/gm)].map(match => match[1])
  assert.ok(fragments.length >= 5)
  writeFileSync(
    join(relay, 'recipes.ts'),
    `import type { TeaRuntime } from '@tea-engine/core'
     import { FX, type World, type Material } from '@tea-engine/core/author'
     import type { Materials } from '@tea-engine/core/compiler'
     declare const world: World, stone: Material, assets: Materials, app: TeaRuntime
     const r = app.renderer
    ` + fragments.join('\n'),
  )
  execFileSync(process.execPath, ['--import', 'tsx', '--test', 'relay.test.ts'], { cwd: relay, stdio: 'inherit' })
  execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'build'], { cwd: relay, stdio: 'inherit' })
  const demo = await preview({
    configFile: false,
    root: relay,
    preview: { host: '127.0.0.1', port: 0, open: false },
    logLevel: 'error',
  })
  try {
    const game = await browser.newPage({ hasTouch: true, viewport: { width: 844, height: 390 } })
    game.on('pageerror', e => issues.push(e.message))
    game.on('response', res => {
      if (!res.ok() && res.status() >= 400) issues.push(res.url())
    })
    await game.goto(demo.resolvedUrls.local[0] + '?inspect')
    const expect = text => game.getByText(text, { exact: true }).waitFor({ state: 'visible', timeout: 8000 })
    const stand = async (x, z, name) => {
      await game.evaluate(([x, z]) => window.player.place({ x, y: 0, z, yaw: 0, pitch: 0 }), [x, z])
      if (name) await expect('Ring ' + name)
    }
    await expect('Next chime · West')
    await stand(2, -0.6, 'East')
    await game.keyboard.press('e')
    await expect('Ring West next')
    await stand(-2, -0.6, 'West')
    await game.getByRole('button', { name: 'Ring West' }).tap()
    await expect('Next chime · North')
    await game.keyboard.press('e')
    await expect('Ring North next')
    await stand(0, -4.6, 'North')
    await game.keyboard.press('e')
    await expect('Next chime · East')
    await stand(2, -0.6, 'East')
    await game.keyboard.press('e')
    await expect('Return to the entrance')
    await stand(0, 5.7)
    await expect('Signal delivered')
    await game.getByRole('button', { name: 'Restart' }).tap()
    await expect('Next chime · West')
    assert.deepEqual(
      await game.evaluate(() => [window.runtime.renderer.actors.count, window.runtime.renderer.flash]),
      [3, 0],
    )
    assert.deepEqual(issues, [])
    console.log(
      'Relay tutorial compiled, rejected wrong and repeated actions, completed and reset with keyboard and touch.',
    )

    await game.goto(demo.resolvedUrls.local[0] + 'lab.html?inspect')
    await game.waitForFunction(() => window.runtime?.time > 0)
    assert.deepEqual(
      await game.evaluate(() => {
        const water = window.runtime.renderer.water
        const [puddle] = water.surfaces
        return [water.surfaces.size, puddle.contains(0, 2.4), puddle.contains(1.9, 3.8), puddle.foamAt(0, 2.4) > 0]
      }),
      [1, true, false, true],
    )
    await game.keyboard.press('r')
    await game.waitForFunction(() => [...window.runtime.renderer.water.surfaces][0].foamAt(0, 2.4) === 0)
    await game.keyboard.down('w')
    await game.waitForFunction(() => {
      const { x, z } = window.player
      const [puddle] = window.runtime.renderer.water.surfaces
      return z < 3.4 && puddle.foamAt(x, z) > 0
    })
    await game.keyboard.up('w')
    await game.keyboard.press('r')
    await game.waitForFunction(() => window.player.z === 5.7)
    const installed = await game.evaluate(() => {
      const { renderer: r } = window.runtime
      const [puddle] = r.water.surfaces
      const [panel] = r.cloth.sheets
      const active = panel === window.curtain.panel && panel.pinned(2, 0)
      const drop = puddle.lift(0, 2.4, { radius: 0.17, target: [0, 1.5, 2.4] })
      puddle.prime(1.3)
      const lifted =
        drop.position[1] > 1 && puddle.level < puddle.restLevel && r.water.mediumAt(drop.position) === puddle
      const hit = r.cloth.sweepSphere([0, 2.5, 5], [0, 2.5, 1], 0.22)
      return [active, lifted, puddle.volumes.length, hit?.cloth === panel && hit.center[2] > 3.2]
    })
    assert.deepEqual(installed, [true, true, 1, true])
    await game.waitForFunction(() => [...window.runtime.renderer.water.surfaces][0].time > 1.5)
    const landing = await game.evaluate(() => {
      const { renderer: r } = window.runtime
      const { basin, deck, restoreGravity } = window.lift()
      basin.prime(3.2)
      deck.clear()
      restoreGravity()
      basin.prime(1.6)
      r.draw(window.runtime.time, 0)
      const state = [deck.elevationAt(4.5, 0), deck.litres > 0, basin.volumes.length, r.gpu.getContext().getError()]
      r.water.remove(basin)
      r.water.wetFloor()
      return state
    })
    assert.deepEqual(landing, [0.16, true, 0, 0])
    assert.deepEqual(
      await game.evaluate(() => {
        const { renderer: r } = window.runtime
        window.curtain.remove()
        r.water.clear()
        return [r.cloth.sheets.size, [...r.water.surfaces][0].volumes.length, r.gpu.getContext().getError()]
      }),
      [0, 0, 0],
    )
    assert.deepEqual(issues, [])
    console.log('Verified the packaged water and cloth recipes, including wading, lifting, overflow and cleanup.')
  } finally {
    await demo.close()
  }
} finally {
  await browser.close()
  await server.close()
}
