import assert from 'node:assert/strict'

// Drive a complete release at a fixed cadence, including the transparent
// pass and the wave crossing the coping. A still must not age the spray.
async function checkSplash(page) {
  await page.evaluate(() => window.runtime.stop())
  await page.keyboard.press('r')
  await page.keyboard.press('g')
  const result = await page.evaluate(async () => {
    const { tea, runtime } = window
    const [pool] = tea.water.surfaces
    const { floor } = tea.water
    floor.clear()
    const advance = steps => {
      for (let i = 0; i < steps; i++) {
        runtime.time += 0.05
        runtime.before(runtime.time, 0.05)
        tea.water.advance(0.05)
      }
    }
    advance(18)
    const { spray } = pool
    const { count, sheetCount } = spray
    const shot = async () => {
      const image = await tea.renderStill({ maxSide: 448, samples: 1 })
      return image.getContext('2d').getImageData(0, 0, image.width, image.height).data
    }
    const withSpray = await shot()
    const frozen = count === spray.count && sheetCount === spray.sheetCount
    spray.count = spray.sheetCount = 0
    const without = await shot()
    spray.count = count
    spray.sheetCount = sheetCount
    let changed = 0
    for (let i = 0; i < without.length; i += 4) if (Math.abs(withSpray[i + 1] - without[i + 1]) > 10) changed++
    advance(17)
    const spilling = pool.rim.active
    await shot()
    advance(18)
    const wet = floor.litres
    advance(60)
    return {
      count,
      sheetCount,
      frozen,
      changed,
      spilling,
      wet,
      drained: floor.litres < wet,
      ended: !pool.volumes.length && !spray.count && !spray.sheetCount,
      error: tea.gpu.getContext().getError(),
    }
  })
  assert.ok(result.count > 300 && result.sheetCount > 10 && result.frozen && result.changed > 100)
  assert.ok(result.spilling && result.wet > 1 && result.drained && result.ended)
  assert.equal(result.error, 0)
}

// Difference two exposures of the same receiving tiles. This catches
// double illumination underwater, a light-independent overlay and stale
// water uniforms after changing or removing a basin.
async function checkCaustics(page) {
  const { day, repeat, motion, night, masked, crossing, error } = await page.evaluate(async () => {
    const { tea, runtime } = window
    runtime.stop()
    const { water, camera } = tea
    const snapshot = async () => {
      const photo = await tea.renderStill({ maxSide: 448, samples: 1 })
      return photo.getContext('2d').getImageData(0, 0, photo.width, photo.height).data
    }
    const shot = async (caustics, time = 2.2, mask = false) => {
      const current = water.add({
        center: [0, 0, 0],
        size: [8.4, 18],
        depth: 2.45,
        swell: 0.046,
        direction: 0.83,
        clarity: 8.7,
        caustics,
        causticReach: 11.9,
        contains: mask ? () => true : undefined,
      })
      current.prime(time)
      const photo = await snapshot()
      water.remove(current)
      return photo
    }
    const difference = (a, b) => {
      let sum = 0
      for (let i = 0; i < a.length; i += 4)
        sum += Math.abs(0.213 * (a[i] - b[i]) + 0.715 * (a[i + 1] - b[i + 1]) + 0.072 * (a[i + 2] - b[i + 2]))
      return (4 * sum) / a.length
    }
    // Inside the last centimetre the camera's near plane used to cut
    // away a band of refracted tiles or the underside of the wave.
    const [pool] = water.surfaces
    pool.clear()
    pool.prime(2.2)
    const near = camera.near
    let crossing = 0
    for (const delta of [0.009, -0.009]) {
      const y = pool.heightAt(0.22, 4.87) + delta
      camera.position.set(0.22, y, 4.87)
      camera.lookAt(0.01, y - 0.12, 0)
      const normal = await snapshot()
      camera.near = 0.005
      camera.updateProjectionMatrix()
      crossing = Math.max(crossing, difference(normal, await snapshot()))
      camera.near = near
      camera.updateProjectionMatrix()
    }
    water.remove(pool)
    camera.position.set(0, -0.8, 0)
    camera.lookAt(3, -2.34, 2)
    const off = await shot(0)
    const lit = await shot(1.06)
    const repeat = difference(off, await shot(0))
    const motion = difference(lit, await shot(1.06, 2.7))
    const masked = difference(off, await shot(1.06, 2.2, true))
    await tea.setSky('night', 0)
    const night = difference(await shot(0), await shot(1.06))
    return {
      day: difference(off, lit),
      repeat,
      motion,
      masked,
      night,
      crossing,
      error: tea.gpu.getContext().getError(),
    }
  })
  assert.ok(crossing < 2, 'The waterline should remain intact when changing the near plane')
  assert.ok(repeat < 0.1, 'No residual light after disabling caustics')
  assert.ok(day > 1 && day < 12 && motion > 0.5 && masked > 0.5, 'Light moves across both pool types')
  assert.ok(night > 0.1 && night < day * 0.85, 'Dimming the sun should leave only softer local lighting')
  assert.equal(error, 0)
}

// Called by the example suite with Tidewater already open. Cross both
// world boundaries so stale listeners and WebGL resources are exercised.
export async function checkDrift(page, touch) {
  const ready = () => window.tea?.cloth.sheets.size === 2 && window.runtime.time > 0.26
  const inWater = () => !!window.tea.water.mediumAt(window.tea.camera.position.toArray())
  await page.keyboard.press('7')
  await page.waitForFunction(ready)
  const still = await page.evaluate(async () => {
    const { tea, runtime } = window
    runtime.stop()
    const [pool] = tea.water.surfaces
    const [sheet] = tea.cloth.sheets
    const start = pool.time,
      pose = sheet.point(8, 10)
    const photo = await tea.renderStill({ maxSide: 448, samples: 4 })
    const state = [
      photo.width,
      pool.time === start,
      String(pose) === String(sheet.point(8, 10)),
      pool.volumes.length > 1,
      pool.level < pool.restLevel,
      tea.gpu.getContext().getError(),
    ]
    const quality = tea.quality
    tea.setQuality('compact')
    tea.draw(runtime.time, 0)
    tea.setQuality(quality)
    runtime.start()
    return state
  })
  assert.deepEqual(still, [448, true, true, true, true, 0])
  // Use the rendered position and camera lens so this gesture still
  // reaches the water as the governor changes the drawing resolution.
  const [x, y, scale] = await page.evaluate(() => {
    const { camera } = window.tea
    const [pool] = window.tea.water.surfaces
    const centre = camera.position.clone().fromArray(pool.volumes[0].position)
    const scale = innerHeight / (2 * Math.tan((camera.fov * Math.PI) / 360) * camera.position.distanceTo(centre))
    const point = centre.project(camera)
    return [innerWidth * (1 + point.x) * 0.5, innerHeight * (1 - point.y) * 0.5, scale]
  })
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + scale * 1.35, { steps: 6 })
  await page.waitForFunction(() => [...window.tea.water.surfaces][0].volumes[0].position[1] < 1.36)
  await page.mouse.up()
  await page.waitForFunction(() => [...window.tea.water.surfaces][0].volumes[0].position[1] > 1.96)
  await page.keyboard.press('g')
  await page.waitForFunction(() => {
    const [pool] = window.tea.water.surfaces
    return !pool.volumes.length && pool.level === pool.restLevel && pool.bubbleCount > 0
  })
  await page.click('#lift')
  await page.click('#float')
  await page.waitForFunction(inWater)
  assert.ok(await page.evaluate(() => window.tea.camera.position.y > 1))
  await page.keyboard.press('f')
  await page.waitForFunction(() => window.tea.camera.position.y < -0.9)
  assert.ok(await page.evaluate(inWater))
  await page.mouse.click(640, 365)
  await page.keyboard.press('n')
  await page.waitForFunction(() => window.tea.environment.clock.night > 0.97)
  await page.keyboard.press('c')
  await page.waitForFunction(() => window.walker.x === 6)
  const grip = await page.evaluate(() => {
    const { tea } = window
    const [sheet] = tea.cloth.sheets
    tea.camera.updateMatrixWorld()
    const p = tea.camera.position.clone().fromArray(sheet.point(12, 16)).project(tea.camera)
    return [((1 + p.x) * innerWidth) / 2, ((1 - p.y) * innerHeight) / 2]
  })
  const held = () =>
    [...window.tea.cloth.sheets].some(sheet => {
      for (let i = 1; i < sheet.rows; i++)
        for (let j = 0; j < sheet.columns; j++) if (sheet.pinned(j, i)) return true
      return false
    })
  await page.mouse.move(...grip)
  await page.mouse.down()
  await page.waitForFunction(held)
  await page.mouse.move(grip[0] - 128, grip[1] + 36, { steps: 5 })
  assert.ok(
    await page.evaluate(() => {
      const [cloth] = window.tea.cloth.sheets
      return cloth.point(12, 16)[0] < 4.96
    }),
  )
  await page.mouse.up()
  assert.equal(await page.evaluate(held), false)
  // Throw at the short, taut folds just below the rail. At 20 Hz the
  // ball moves almost a diameter per draw. Check both faces and verify
  // the space over the rail stays open.
  await page.evaluate(() => window.runtime.stop())
  for (const [side, pitch] of [
    [1, 0.37],
    [-1, 0.37],
    [1, 0.58],
  ]) {
    await page.keyboard.press('c')
    await page.keyboard.press('c')
    await page.evaluate(
      ({ side, pitch }) => {
        const { walker, runtime, tea } = window
        walker.z = 1.65 + side * 3.37
        walker.pitch = pitch
        walker.yaw = side === 1 ? 0 : Math.PI
        runtime.before(runtime.time, 0)
        tea.camera.updateMatrixWorld()
      },
      { side, pitch },
    )
    await page.keyboard.press('e')
    const path = await page.evaluate(side => {
      const { runtime, tea } = window
      const ball = tea.actors.root.getObjectByName('ball')
      return Array.from({ length: 14 }, () => {
        runtime.time += 0.05
        runtime.before(runtime.time, 0.05)
        tea.cloth.advance(0.05)
        return (ball.position.z - 1.65) * side
      })
    }, side)
    if (pitch > 0.5) assert.ok(path.at(-1) < -1, 'A high lob should clear the rail')
    else {
      const nearest = Math.min(...path)
      assert.ok(nearest > 0.23 && nearest < 0.48, 'The ball must reach the folds and remain in front')
      assert.ok(path.at(-1) > nearest + 0.32, 'The top of the curtain should rebound')
    }
  }
  await page.evaluate(() => window.runtime.start())
  // Reopen the curtains to restore rest positions after dragging.
  await page.keyboard.press('c')
  await page.keyboard.press('c')
  await page.keyboard.press('e')
  const displaced = () =>
    [...window.tea.cloth.sheets].some(sheet => sheet.positions.some((value, i) => i % 3 === 2 && value < 1.38))
  await page.waitForFunction(displaced)
  await page.keyboard.press('c')
  await page.keyboard.press('c')
  await page.keyboard.down('w')
  await page.waitForFunction(displaced)
  await page.waitForFunction(() => window.walker.z < 1)
  await page.keyboard.up('w')
  await page.keyboard.press('r')
  await page.waitForFunction(() => window.tea.environment.clock.night < 0.02)
  assert.equal(await page.evaluate(() => window.tea.gpu.getContext().getError()), 0)
  await checkSplash(page)
  await checkCaustics(page)
  await page.keyboard.press('5')
  await page.waitForFunction(() => window.tea?.cloth.sheets.size === 0 && window.tea.water.surfaces.size === 3)
  await page.close()

  const scene = name => touch.getByRole('button', { name, exact: true })
  await scene('Drift').tap()
  await touch.waitForFunction(ready)
  for (const size of [
    { width: 320, height: 640 },
    { width: 844, height: 390 },
    { width: 390, height: 844 },
  ]) {
    await touch.setViewportSize(size)
    assert.ok(
      await touch.evaluate(() => {
        const buttons = [...document.querySelectorAll('button')]
          .map(button => button.getBoundingClientRect())
          .filter(b => b.width)
        return buttons.every(
          (b, i) =>
            b.x >= 0 &&
            b.right <= innerWidth + 0.5 &&
            b.y >= 0 &&
            b.bottom <= innerHeight + 0.5 &&
            buttons.every(
              (a, j) =>
                i === j ||
                a.right <= b.left + 0.5 ||
                a.left >= b.right - 0.5 ||
                a.bottom <= b.top + 0.5 ||
                a.top >= b.bottom - 0.5,
            ),
        )
      }),
      'Every touch control must remain reachable at ' + size.width,
    )
  }
  await touch.tap('#dive')
  await touch.waitForFunction(() => window.tea.camera.position.y < -0.9)
  assert.ok(await touch.evaluate(inWater))
  await touch.tap('#curtain')
  await touch.waitForFunction(() => window.walker.x === 6)
  await touch.tap('#throw')
  await touch.waitForFunction(displaced)
  assert.deepEqual(await touch.evaluate(() => [window.tea.floatHDR, window.tea.gpu.getContext().getError()]), [
    false,
    0,
  ])
  await checkSplash(touch)
  await scene('Sea').tap()
  await touch.waitForFunction(() => window.tea?.water.surfaces.size === 3)
}
