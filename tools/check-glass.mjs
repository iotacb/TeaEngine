import assert from 'node:assert/strict'

// Place only the launch's glazed cabin over a patch of the pool. Look
// down through it at the water, then up through the water at the pane.
export async function checkGlass(page) {
  const values = await page.evaluate(async () => {
    const r = window.tea
    const actor = r.actors.spawn('launch')
    const camera = r.camera
    const position = camera.position.clone()
    const orientation = camera.quaternion.clone()
    actor.casts = actor.reflected = false
    for (const mesh of actor.children.slice()) if (mesh.material.name !== 'glass') actor.remove(mesh)
    const { divider, channel } = r
    const result = []
    // The bath is 25 cm deep. A thinner cabin also fits entirely below
    // the waterline, and a fourth placement straddles both layers.
    actor.scale.y = 0.16
    const capture = async frost => {
      r.finishes.set('Cabin windows', { frost, weathering: 0, absorptionDistance: 1 })
      r.resetHistory()
      r.draw(0, 0)
      const print = await r.renderStill({ maxSide: 352, samples: 1 })
      const ctx = print.getContext('2d')
      return ctx.getImageData(print.width / 2 - 33, print.height / 2 - 19, 66, 38).data
    }
    try {
      for (const [pane, eye, inspect] of [
        [2.22, 3.75, 1],
        [2.22, 3.75, 0],
        [2.22, 0.93, 0],
        [0.94, 2.45, 0],
        [1.06, 2.58, 1],
      ]) {
        r.divider = inspect
        r.channel = 'roughness'
        actor.position.set(21.45, pane - 1.53 * actor.scale.y, 0.31)
        camera.position.set(21.45, eye, 0.1)
        camera.lookAt(21.45, pane, 0.0)
        const clear = await capture(0)
        const frosted = await capture(1)
        const delta = clear.reduce((t, v, i) => t + Math.abs(v - frosted[i]), 0)
        result.push(delta / (clear.length * 0.75))
      }
      return { result, error: window.graphicsError(r), backend: r.backend }
    } finally {
      r.actors.despawn(actor)
      r.finishes.reset('Cabin windows')
      r.divider = divider
      r.channel = channel
      camera.position.copy(position)
      camera.quaternion.copy(orientation)
      r.resetHistory()
    }
  })
  const [outside, above, below, submerged, crossing] = values.result
  console.log('Pool glass', values.backend, { outside, above, below, submerged, crossing })
  assert.equal(values.error, 0)
  // Frost adds 0.48 to the pane's inspected roughness (about 122 levels).
  // If the water overwrites a foreground pane the difference is close to zero.
  for (const delta of [outside, crossing]) assert.ok(Math.abs(delta - 122) < 3, 'Water covered a foreground pane')
  for (const delta of [above, below, submerged]) assert.ok(delta > 0.25, 'Missing transmitted glass')
}
