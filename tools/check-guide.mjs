/** Compile and open the examples from the bundled guides.
 * Run after test:starter so the project has its local dependencies. */
import { readFileSync, writeFileSync, mkdirSync, cpSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { preview } from 'vite'
import { launch, watchGraphics } from './browser.mjs'
import sharp from 'sharp'
import assert from 'node:assert/strict'
const project = resolve('.work/check-starter')
const cwd = join(project, 'guide')
mkdirSync(cwd, { recursive: true })
const guide = readFileSync(join(project, 'node_modules/@tea-engine/core/README.md'), 'utf8')
const finishes = readFileSync(join(project, 'docs/finishes.md'), 'utf8')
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
  await watchGraphics(page)
  page.on('pageerror', err => issues.push(err.message))
  page.on('console', m => {
    if (/WebGL|WebGPU|shader error/i.test(m.text()) && m.type() === 'error') issues.push(m.text())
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
  const custom = finishes.match(/^```glsl\r?\n([\s\S]*?)^```/m)
  assert.ok(custom)
  const duskRoom = blocks[0][2].replace('new World({', 'new World({\n' + props + ',')
  writeFileSync(join(cwd, 'room.ts'), duskRoom)
  writeFileSync(
    join(cwd, 'main.ts'),
    blocks[2][2].replace(
      "backend: 'auto'",
      "backend: location.search === '?custom' ? 'webgl2' : 'auto', inspectable: location.search === '?custom'",
    ) +
      `
    import { BoxGeometry, LineSegments, Mesh, Points, ShaderMaterial } from 'three'
    import { isWebGPU } from '@tea-engine/core'
    if (location.search === '?custom') {
      const gpu = r.gpu
      if (isWebGPU(gpu)) throw Error('The custom shader requested WebGL 2')
      // A pane crossing a pool should be submitted on both sides of
      // the surface. Other primitives should render exactly once.
      r.water.remove(puddle)
      r.water.add({ center: [0, 0.3, 1], size: [3, 2], depth: 0.3, resolution: 32 })
      const pane = r.actors.spawn('pane')
      pane.position.set(0, 0.9, 1)
      const geometry = new BoxGeometry()
      const shader = new ShaderMaterial({
        vertexShader: 'void main() { gl_PointSize = 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
        fragmentShader: ${JSON.stringify(custom[1])},
      })
      r.divider = 0
      r.camera.layers.enable(1)
      const effects = [new Mesh(geometry, shader), new Points(geometry, shader.clone()), new LineSegments(geometry, shader.clone())]
      for (const effect of effects) {
        effect.position.set(0, 1.65, 2)
        effect.layers.set(1)
        r.scene.add(effect)
      }
      const hits = [0, 0, 0, 0]
      ;[...effects, pane.children[0]].forEach((object, i) => {
        object.onAfterRender = (_, __, camera) => { if (camera === r.camera) hits[i]++ }
      })
      app.after = () => {
        document.body.dataset.custom = String(gpu.getContext().getError())
        document.body.dataset.draws = hits.join(',')
        hits.fill(0)
      }
    }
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
  // Adding a glass model also changes the contact mesh. Re-bake the
  // fixture separately from the executable guide and its single-sky test.
  writeFileSync(
    join(cwd, 'room.ts'),
    duskRoom.replace(
      'await pack(level',
      `
      import { Kind } from '@tea-engine/core/author'
      level.model('pane', () => level.box(
        { ...stucco, kind: Kind.glass, finish: { transmission: 1 } }, [0, 0, 0], [1, 2, 0.02]
      ))
      await pack(level`,
    ),
  )
  build('build')
  await page.goto(server.resolvedUrls.local[0] + '?custom')
  await page.waitForSelector('body[data-custom][data-sky="dusk"]')
  assert.equal(await page.getAttribute('body', 'data-custom'), '0')
  assert.equal(await page.getAttribute('body', 'data-draws'), '1,1,1,2')
  assert.deepEqual(issues, [])
  console.log('Custom meshes, points and lines wrote both WebGL 2 attachments once across the split glass pass.')
  await page.goto(server.resolvedUrls.local[0] + 'lab.html?inspect')
  await page.waitForSelector('#pass')
  assert.equal(await page.evaluate(() => window.tea.actors.count), 1)
  const materials = await page.evaluate(() => {
    const { finishes } = window.tea
    const saved = finishes.get('Slate')
    finishes.set('Slate', { wetness: 0.91 })
    const applied = finishes.get('Slate').wetness
    finishes.reset('Slate')
    return [finishes.names.sort(), applied, finishes.get('Slate').wetness, saved.wetness]
  })
  assert.deepEqual(materials, [['Gold', 'Slate'], 0.91, 0.12, 0.12])
  assert.equal(await page.locator('.tea-finishes').count(), 1)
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
  const materialsCode = [...finishes.matchAll(/^```ts\r?\n([\s\S]*?)^```/gm)].map(match => match[1])
  assert.equal(materialsCode.length, 7)
  writeFileSync(
    join(relay, 'surfaces.ts'),
    "import type { TeaRenderer } from '@tea-engine/core'\n" +
      "import type { World } from '@tea-engine/core/author'\n" +
      'declare const r: TeaRenderer, w: World\n' +
      materialsCode.join('\n'),
  )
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
    await watchGraphics(game)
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
      const state = [deck.elevationAt(4.5, 0), deck.litres > 0, basin.volumes.length, window.graphicsError(r)]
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
        return [r.cloth.sheets.size, [...r.water.surfaces][0].volumes.length, window.graphicsError(r)]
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
