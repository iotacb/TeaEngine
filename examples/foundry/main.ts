import { TeaRuntime, Walker, CollisionMap, ExplorerInput } from '@tea-engine/core'
import './foundry.css'
const el = (s: string) => document.getElementById(s)!
const views = [
  { x: 1.04, y: 0, z: 6.23, yaw: 0.148, pitch: 0.072 },
  { x: -1.84, y: 0, z: 3.88, yaw: -0.59, pitch: -0.433 },
  { x: -0.55, y: 0, z: -6.72, yaw: 0.29, pitch: -0.17 },
]
async function run() {
  const query = new URLSearchParams(location.search)
  const canvas = document.querySelector('canvas')!
  const app = await TeaRuntime.create(canvas, {
    world: 'foundry',
    quality: query.has('compact') ? 'compact' : 'auto',
    compat: query.has('compat'),
    small: query.has('compact') ? true : undefined,
    progress: n => (el('loading').textContent = 'Opening the engine house   ' + Math.round(n * 100) + '%'),
  })
  const r = app.renderer
  r.camera.fov = 57
  r.camera.updateProjectionMatrix()
  Object.assign(r.look, {
    exposure: 1.13,
    gi: 1.06,
    shafts: 0.72,
    density: 0.013,
    bloom: 0.06,
    grain: 0.009,
    contrast: 1.23,
    vignette: 0.95,
    split: 0.13,
  })
  r.sensor.enabled = true
  r.sensor.dispersion = 0.23
  const input = new ExplorerInput(canvas, el('stick'))
  const walker = new Walker(new CollisionMap(r.content.world.colliders), views[0])
  const wheel = r.actors.spawn('flywheel')
  wheel.position.set(0, 2.542, -0.92)
  const film = r.water.wetFloor({
    bounds: [-5.7, -8.5, 5.7, 8.5],
    level: 0,
    cells: [112, 168],
    elevation: (x, z) => 0.00046 * x + 0.0022 * Math.sin(x * 2 + z) * Math.cos(0.8 * z - x),
    evaporation: 0.008,
    drain: (x, z) => (x < -3 && z > 4 ? 0.55 : 0),
  })
  const mist = r.mist({
    bounds: [-4.9, 0, -1.2, 3.8, 5.7, 4.4],
    cells: [46, 28, 30],
    drift: [-0.31, 0, 0.043],
    lift: 0.91,
    extinction: 1.89,
    tint: [0.68, 0.74, 0.85],
  })
  const pipe = mist.add([-2.267, 0.94, 1.54], 0.41, 4.2)
  mist.add([2.267, 0.94, 1.54], 0.29, 1.7)
  mist.advance(1)
  for (let i = 0; i < 32; i++) film.pour(Math.cos(i * 1.72) * 1.8, 3.45 + 1.57 * Math.sin(i * 1.31), 1.81)
  for (let i = 0; i < 4; i++) film.advance(1)
  walker.onStep = p => {
    r.water.disturb([p.x, p.y, p.z])
  }
  let view = 0,
    spouting = true
  function pick(i: number) {
    view = i
    walker.place(views[i])
    r.resetHistory()
    el('switch').querySelector('b')!.textContent = '0' + (i + 1)
  }
  function toggle(name: string, action: (on: boolean) => void) {
    const button = el(name)
    input.bind(button, () => {
      const state = button.getAttribute('aria-pressed') !== 'true'
      button.setAttribute('aria-pressed', String(state))
      action(state)
    })
  }
  input.bind(el('switch'), () => pick((view + 1) % 3))
  input.bind(el('pour'), () => {
    const x = walker.x - 1.42 * Math.sin(walker.yaw),
      z = walker.z - 1.42 * Math.cos(walker.yaw)
    if (!film.pour(x, z, 24)) film.pour(walker.x, walker.z, 24)
    r.water.disturb([x, 0, z], 1.2)
  })
  toggle('steam', b => {
    spouting = b
    for (const v of mist.vents) v.rate = b ? 2.8 : 0
    if (b) mist.burst(pipe.at, 0.55)
  })
  toggle('relief', b => (r.directionality = Number(b)))
  toggle('reflection', b => (r.reflectionMix = Number(b)))
  toggle('sensor', b => (r.sensor.enabled = b))
  toggle('temporal', b => (r.temporalDetail = b))
  input.onAction = key => {
    if (/^Digit[123]$/.test(key)) pick(+key.at(-1)! - 1)
    if (key === 'Space') el('pour').click()
  }
  const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches
  walker.motion = Number(motion)
  app.before = (time, dt) => {
    const move = input.sample(dt)
    walker.look(move.dx, move.dy)
    walker.update(dt, move)
    walker.camera(r.camera, time)
    if (motion) wheel.rotation.z += dt * 0.78
    if (spouting) pipe.rate = 3.26 + Math.sin(time * 2.7) * 1.6
    const compact = r.quality === 'compact'
    for (const id of ['reflection', 'temporal']) (el(id) as HTMLButtonElement).disabled = compact
  }
  if (query.has('inspect')) Object.assign(window, { runtime: app, tea: r, film, walker, mist })
  input.resume(false)
  document.querySelector('footer')!.hidden = false
  el('loading').hidden = true
  app.start()
}
run().catch(e => {
  el('loading').textContent = String(e)
  throw e
})
