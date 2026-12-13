import { TeaRuntime, Walker, CollisionMap, ExplorerInput } from '../../src/engine'

const el = (id: string) => document.getElementById(id)!
const progress = el('progress')
const query = new URLSearchParams(location.search)

async function openGallery() {
  const view = el('view') as HTMLCanvasElement
  const runtime = await TeaRuntime.create(view, {
    world: 'meridian',
    progress: p => {
      progress.textContent = 'Opening the gallery · ' + Math.round(p * 100) + '%'
    },
  })
  const r = runtime.renderer
  Object.assign(r.look, {
    exposure: 1.04,
    contrast: 1.15,
    bloom: 0.06,
    density: 0.011,
    shafts: 0.47,
    gi: 1,
    vignette: 0.95,
    split: 0.08,
  })
  const walker = new Walker(new CollisionMap(r.content.world.colliders), {
    x: 1.66,
    y: 0.06,
    z: 6.25,
    yaw: 0.26,
    pitch: 0.074,
  })
  walker.onStep = p => {
    r.water.disturb([p.x, p.y, p.z])
  }
  r.camera.fov = 55
  r.camera.updateProjectionMatrix()
  const input = new ExplorerInput(view, el('stick'))
  const globe = r.actors.spawn('globe'),
    outer = r.actors.spawn('orbit'),
    inner = r.actors.spawn('orbit')
  const actors = [outer, inner, globe]
  for (const a of actors) a.position.set(0, 2.38, 0)
  inner.scale.setScalar(0.78)
  let orbit = 1.96,
    running = !matchMedia('(prefers-reduced-motion: reduce)').matches
  const toggle = (name: string, apply: (enabled: boolean) => void, on = true) => {
    const button = el(name)
    button.setAttribute('aria-pressed', String(on))
    input.bind(button, () => {
      on = !on
      button.setAttribute('aria-pressed', String(on))
      apply(on)
    })
  }
  toggle(
    'motion',
    on => {
      running = on
    },
    running,
  )
  toggle('gi', on => {
    r.look.gi = on ? 1 : 0
  })
  toggle('shadows', on => {
    for (const a of actors) a.casts = on
  })
  toggle('rays', on => {
    r.look.shafts = on ? 0.47 : 0
  })
  toggle(
    'torch',
    on => {
      r.flash = on ? 1 : 0
    },
    false,
  )
  // Meridian has a single irradiance bake. The starter day track reuses
  // it at different tints and intensities while the sundial casts new shadows.
  toggle('day', on => void r.setDayCycle(on ? 60 : 0), false)
  r.environment.weather.lightning = !matchMedia('(prefers-reduced-motion: reduce)').matches
  const weather = el('weather')
  const forecasts = ['clear', 'cloudy', 'rain', 'thunderstorm'] as const
  let forecast = 0
  input.bind(weather, async () => {
    const i = (forecast = (forecast + 1) % forecasts.length)
    try {
      if (!(await r.setWeather(forecasts[i], 2.7))) return
      weather.textContent = ['Clear', 'Cloudy', 'Rain', 'Storm'][i]
      weather.setAttribute('aria-label', 'Change weather, now ' + forecasts[i])
    } catch {
      forecast = forecasts.indexOf(r.environment.weather.preset)
      weather.textContent = 'Retry'
    }
  })
  function guide(touch: boolean) {
    el('guide').textContent = touch
      ? 'Left thumb to walk · drag on the right to look'
      : 'WASD to walk  ·  Drag to look  ·  H to hide controls'
  }
  guide(matchMedia('(pointer:coarse)').matches)
  input.onTouch = () => guide(true)
  input.onAction = code => {
    const button: Record<string, string> = {
      Space: 'motion',
      KeyG: 'gi',
      KeyF: 'torch',
      KeyR: 'rays',
      KeyT: 'day',
      KeyK: 'weather',
    }
    if (button[code]) el(button[code]).click()
    if (code === 'KeyH') document.body.classList.toggle('clean')
  }
  input.captureTab = false
  input.resume(false)

  const study = query.has('qa')
  if (study || query.has('inspect')) Object.assign(window, { runtime, tea: r, walker })
  if (study) document.body.classList.add('clean')
  walker.camera(r.camera, 0)
  runtime.before = (time, dt) => {
    if (!study) {
      const command = input.sample(dt)
      walker.look(command.dx, command.dy)
      walker.update(dt, command)
      walker.camera(r.camera, time)
    }
    if (!study && running) orbit += dt
    globe.rotation.set(0.16, 0.42 * orbit, 0.29, 'ZXY')
    outer.rotation.set(0.46, orbit * 0.286, 0.315 * orbit, 'YXZ')
    inner.rotation.set(0.41 * orbit, -0.38 * orbit, -0.642 * orbit, 'YXZ')
  }
  runtime.after = () => {
    progress.hidden = true
    document.querySelector('footer')!.hidden = false
    runtime.after = undefined
  }
  runtime.start()
}

openGallery().catch(error => {
  progress.textContent = 'Could not load Meridian. ' + String(error)
  console.error(error)
})
