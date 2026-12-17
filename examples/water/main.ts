import {
  CollisionMap,
  defaults,
  download,
  embeddedAssets,
  jpeg,
  ExplorerInput,
  TeaRuntime,
  Walker,
  waterTerrain,
  type WaterSurface,
} from '@tea-engine/core'
import { Vector3 } from 'three'
import { attachFinishEditor } from '@tea-engine/core/inspector'
import { discharge, fillStream, point } from './stream'
import { beach } from './beach'
import { startDrift } from './drift'

const canvas = document.querySelector('canvas')!
const output = document.querySelector('output')!
const el = (id: string) => document.getElementById(id)!
const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('nav button'))
const query = new URLSearchParams(location.search)
const scenes = ['#ocean', '#sea', '#waterfall', '#puddles', '#pool', '#shore', '#drift']
const read = embeddedAssets()
const initialScene = () => Math.max(0, scenes.indexOf(location.hash || (read ? '#drift' : '#ocean')))
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
const start = { x: 24, y: 0.83, z: 4, pitch: -0.39, yaw: 0 }

async function open(initial: number) {
  const drift = initial === 6
  const world = drift ? 'drift' : 'water'
  const app = await TeaRuntime.create(canvas, {
    world,
    read,
    backend: query.has('webgl') ? 'webgl2' : query.has('webgpu') ? 'webgpu' : 'auto',
    output: query.has('hdr') ? 'hdr' : query.has('sdr') ? 'sdr' : 'auto',
    compat: query.has('compat'),
    inspectable: query.has('channels'),
  })
  document.getElementById('tea-files')?.remove()
  const r = app.renderer,
    { camera, water } = r
  Object.assign(r.look, {
    contrast: 1.16,
    vignette: 0.8,
    grain: 0.009,
    split: 0.25,
    density: 0.006,
    dust: 0,
    flare: 0.38,
  })
  r.screenBounce = 0.91
  camera.far = 185
  camera.fov = 52
  camera.updateProjectionMatrix()
  const input = new ExplorerInput(canvas, el('stick'))
  const walker = new Walker(new CollisionMap(r.content.world.colliders), start)
  input.captureTab = false
  input.resume(false)
  const abort = new AbortController()
  const edit = query.has('materials')
  const editor = attachFinishEditor(r, { open: edit, selected: 'Deck' })
  abort.signal.addEventListener('abort', editor.dispose)
  function choose(index: number) {
    // An embedded srcdoc view has no addressable path of its own.
    if (location.protocol !== 'about:' && location.hash !== scenes[index])
      history.replaceState(null, '', scenes[index])
    if (drift === (index === 6)) {
      if (drift) resetDrift()
      else select(index)
      return
    }
    // Keep the same canvas across world switches. Release the
    // departing controls, textures, material programs and geometry.
    abort.abort()
    input.dispose()
    r.gpu.resetState()
    app.dispose()
    document.querySelector('footer')!.hidden = true
    output.hidden = false
    output.textContent = 'Opening Tidewater…'
    void open(index).catch(failed)
  }
  const photo = el('photo') as HTMLButtonElement
  const status = el('photo-status')
  const hdr = r.canRenderEXR
  photo.hidden = photo.disabled = false
  photo.title = hdr ? 'Save HDR photo (.exr, P)' : 'Save photo (.jpg, P)'
  photo.setAttribute('aria-label', photo.title)
  status.textContent = ''
  let feedback = 0
  abort.signal.addEventListener('abort', () => {
    clearTimeout(feedback)
    status.textContent = ''
    photo.hidden = true
  })
  async function savePhoto() {
    if (photo.disabled) return
    photo.disabled = true
    clearTimeout(feedback)
    status.textContent = hdr ? 'Developing OpenEXR…' : 'Developing photo…'
    const name = 'Tidewater-' + (scenes.includes(location.hash) ? location.hash : scenes[initial]).slice(1)
    try {
      const options = { maxSide: app.mobile ? 1280 : 1920 }
      const blob = hdr ? await r.renderEXR(options) : await jpeg(await r.renderStill(options))
      if (abort.signal.aborted) return
      const url = URL.createObjectURL(blob)
      download(url, name + (hdr ? '.exr' : '.jpg'))
      setTimeout(() => URL.revokeObjectURL(url), 30000)
      status.textContent = ''
    } catch (error) {
      if (abort.signal.aborted) return
      console.error(error)
      status.textContent = 'Could not save this photo.'
      feedback = window.setTimeout(() => {
        status.textContent = ''
      }, 3500)
    } finally {
      if (!abort.signal.aborted) photo.disabled = false
    }
  }
  input.bind(photo, 'KeyP')
  const shortcuts = (key: string) => {
    if (/^Digit[1-7]$/.test(key)) choose(Number(key[5]) - 1)
    else if (key === 'KeyH') document.body.classList.toggle('clean')
    else if (key === 'KeyP') void savePhoto()
    else if (key === 'KeyM') {
      editor.open = editor.element.hidden || !editor.open
      editor.element.hidden = false
    }
  }
  window.addEventListener('hashchange', () => choose(initialScene()), { signal: abort.signal })
  buttons.forEach((button, i) => {
    button.setAttribute('aria-pressed', String(i === initial))
    input.bind(button, () => choose(i))
  })
  el('pilot').hidden = el('source').hidden = drift
  el('rain').hidden = drift
  el('rain').setAttribute('aria-pressed', 'false')
  el('drift-tools').hidden = !drift
  app.after = () => {
    output.hidden = true
    document.querySelector('footer')!.hidden = false
    app.after = undefined
  }
  let resetDrift: () => void
  if (drift) {
    resetDrift = startDrift(app, input, walker, canvas, shortcuts, abort.signal)
    if (query.has('inspect')) Object.assign(window, { runtime: app, tea: r, walker, boat: undefined })
    app.start()
    return
  }
  walker.onStep = (p, run) => water.disturb([p.x, p.y, p.z], run ? 2.3 : 1.55)
  const boat = r.actors.spawn('launch')
  const ring = r.actors.spawn('ring')
  let sea: WaterSurface, bath: WaterSurface, lake: WaterSurface
  let bed: ReturnType<typeof waterTerrain> | undefined
  const source = el('source')
  function supply(on: boolean) {
    lake.falls[0].flow = on ? discharge : 0
    source.setAttribute('aria-pressed', String(on))
  }
  input.bind(source, () => supply(!lake.falls[0].flow))
  function harbour() {
    const bath = water.add({
      center: [24, 1.06, 0],
      size: [10, 12],
      resolution: 152,
      depth: 0.25,
      clarity: 1.21,
      refraction: 1.32,
      caustics: 1.42,
      capillary: 1.23,
      projectedCaustics: 0.84,
      bubbles: 1.35,
      swell: 0.047,
      damping: 1.38,
      color: [0.008, 0.143, 0.217],
      waterfalls: [
        {
          // Feed the tiled channel under the middle arch. The water runs
          // over its sill before it drops into the bath.
          lip: [24, 4.185, -6.8],
          width: 2.04,
          velocity: [0, 1.62],
          flow: 0.53,
          spacing: app.mobile ? 0.11 : 0.098,
          bed(x, z) {
            if (z >= -5.44) return 0.83
            if (Math.abs(x - 24) > 1.21 && z < -5.98) return 5
            return 4.185
          },
        },
      ],
    })
    water.add({
      center: [16.5, 1.077, 0],
      size: [4.8, 11],
      resolution: 172,
      depth: 0.024,
      speed: 0.83,
      damping: 2.1,
      clarity: 0.25,
      contains(x, z) {
        const rough =
          0.09 * Math.sin(x * 5 + z * 2) + 0.052 * Math.cos(8 * z - x * 3) + 0.04 * Math.sin(13 * x + z * 9)
        return [
          [16.1, -0.8, 1.51, 1.25],
          [16.92, 0.41, 1.19, 1.52],
          [15.2, 2.4, 0.74, 0.47],
          [17.22, -3.54, 1.16, 0.65],
          [17.9, 2.29, 0.5, 0.36],
        ].some(([a, b, w, h]) => ((x - a) / w) ** 2 + ((z - b) / h) ** 2 < 1 + rough * 2)
      },
    })
    return bath
  }
  let scene = -1,
    automatic = true,
    touch = matchMedia('(pointer:coarse)').matches
  let x = 0,
    z = 0,
    yaw = 0,
    speed = 0,
    turn = 0,
    orbit = 0,
    elevation = 0,
    range = 0
  const pilot = el('pilot')
  function guide() {
    const verb = scene < 2 ? 'steer' : 'walk'
    el('guide').textContent = touch
      ? 'Left thumb to ' + verb + '  ·  Drag right to look  ·  Tap to splash'
      : 'WASD to ' + verb + '  ·  Drag to look  ·  Click to splash  ·  H to hide'
  }
  function helm(on: boolean) {
    automatic = on
    pilot.setAttribute('aria-pressed', String(on))
  }
  function select(index: number) {
    editor.element.hidden = !edit && index !== 4
    const valley = index === 2
    const shore = index === 5
    // Sample the rock faces once and only allocate the mountain flow here.
    if (scene === -1 || valley !== (scene === 2)) {
      for (const body of water.surfaces) water.remove(body)
      if (valley) {
        bed ??= waterTerrain(r.content, [-64, 0, -9, -44, 16, 24])
        lake = fillStream(water, app.mobile, bed)
      } else bath = harbour()
    }
    scene = index
    input.reset()
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === index)))
    guide()
    pilot.hidden = scene >= 2
    source.hidden = !valley
    boat.visible = scene < 2
    ring.visible = !valley
    r.look.density = valley ? 0.0075 : 0.006
    const terrace = scene === 3 || scene === 4
    if (terrace && !app.mobile) {
      // A local volume leaves the rest of the coast in clear air.
      const mist = r.mist({
        bounds: [21.1, 0.94, -6.8, 27.4, 4.35, -2.86],
        cells: [28, 17, 20],
        drift: [0.38, 0.05, 0.29],
        lift: 0.63,
        dissipation: 1.04,
        extinction: 0.41,
        tint: [0.56, 0.68, 0.77],
      })
      for (const x of [23.19, 23.76, 24.3, 24.9]) mist.add([x, 1.24, -5.27], 0.69, 1.08)
      mist.advance(0.84)
    } else r.mist()
    r.look.exposure = valley ? 0.78 : terrace ? 0.66 : defaults.exposure
    r.look.contrast = valley ? 1.28 : terrace ? 1.24 : 1.16
    camera.fov = valley ? 59 : shore ? 64 : 52
    camera.updateProjectionMatrix()
    helm(!matchMedia('(prefers-reduced-motion: reduce)').matches)
    if (!valley) {
      if (sea) water.remove(sea)
      sea = water.add({
        center: shore ? [-9, 0, 21] : [0, 0, 0],
        size: shore ? [56, 38] : [44, 44],
        ocean: true,
        resolution: shore ? (app.mobile ? 176 : 276) : app.mobile ? 132 : 188,
        swell: shore ? 0.38 : scene === 0 ? 0.68 : 0.17,
        direction: shore ? 1.49 : 1.12,
        depth: shore ? 1.4 : 9,
        clarity: shore ? 1.53 : undefined,
        seabed: shore ? beach : undefined,
        speed: shore ? 3.85 : 2.85,
        damping: 0.73,
        color: shore ? [0.026, 0.106, 0.107] : scene === 0 ? [0.008, 0.076, 0.128] : [0.008, 0.194, 0.211],
      })
    }
    water.clear()
    if (valley) {
      supply(true)
      lake.prime(6.5)
    } else if (scene === 4) bath.prime(3.2)
    if (scene < 2) {
      x = scene === 0 ? 0 : -5
      z = scene === 0 ? 6 : 1
      yaw = -1.24
      speed = automatic ? 5.4 : 0
      turn = automatic ? 0.65 : 0
      orbit = scene === 0 ? -2.29 : 1.16
      elevation = scene === 0 ? 0.62 : 0.235
      range = scene === 0 ? 12 : 11
      boat.rotation.set(0, yaw, 0)
      boat.position.set(x, 0, z)
    } else {
      const narrow = camera.aspect < 0.8
      const [x, y, z] = point(-1.5, 0.32, 8.65)
      // Look along the beach on narrow screens so the sand stays in
      // frame as the breaker rolls towards the player.
      const shoreZ = narrow ? 27.5 : 27
      walker.place(
        scene === 2
          ? { x, y, z, yaw: Math.PI - 0.048, pitch: 0.025 }
          : shore
            ? { x: -7, y: beach(-7, shoreZ), z: shoreZ, yaw: narrow ? 1.17 : 0.64, pitch: narrow ? -0.35 : -0.285 }
            : scene === 3
              ? { x: 16.3, y: 1.065, z: 3.8, yaw: -0.065, pitch: -0.57 }
              : { ...start, z: narrow ? 5.15 : 4 },
      )
      walker.camera(camera, 0)
    }
    r.resetHistory()
  }
  input.bind(el('reset'), () => select(scene))
  input.bind(pilot, () => helm(!automatic))
  input.bind(el('rain'), () => {
    const rain = r.environment.weather.preset !== 'rain'
    el('rain').setAttribute('aria-pressed', String(rain))
    void r.setWeather(rain ? 'rain' : 'clear', 1.25)
  })
  input.onTouch = () => {
    touch = true
    guide()
  }
  input.onAction = key => {
    if (key === 'KeyR') select(scene)
    if (key === 'ZoomIn' || key === 'ZoomOut') range = clamp(range + (key === 'ZoomIn' ? -1 : 1), 6.5, 20)
    shortcuts(key)
  }
  let tap: PointerEvent | undefined
  canvas.addEventListener(
    'pointerdown',
    e => {
      tap = e
    },
    { signal: abort.signal },
  )
  canvas.addEventListener(
    'pointerup',
    e => {
      if (!tap || tap.pointerId !== e.pointerId || Math.hypot(e.clientX - tap.clientX, e.clientY - tap.clientY) > 6)
        return
      // A scene shortcut and a tap can both arrive before the next draw.
      camera.updateMatrixWorld()
      const ray = new Vector3(
        (e.clientX / canvas.clientWidth) * 2 - 1,
        1 - (e.clientY / canvas.clientHeight) * 2,
        0.5,
      )
        .unproject(camera)
        .sub(camera.position)
        .normalize()
      if (ray.y >= -0.01) return
      for (const body of water.surfaces) {
        const p = camera.position
        let d = (body.level - p.y) / ray.y
        // Refine the ray hit for the moving ocean.
        for (let i = 0; i < 3; i++) {
          const h = body.heightAt(p.x + ray.x * d, p.z + ray.z * d)
          if (h !== undefined) d = (h - p.y) / ray.y
        }
        if (d < 0 || d > 42) continue
        if (body.disturb(p.x + ray.x * d, p.z + ray.z * d, 4.3, body === sea ? 1.12 : 0.41, 0.95)) break
      }
    },
    { signal: abort.signal },
  )

  function sail(dt: number, command: ReturnType<ExplorerInput['sample']>) {
    if (automatic && (command.forward || command.strafe)) helm(false)
    const target = automatic ? 5.4 : command.forward * (command.run ? 9 : 6)
    speed += (target - speed) * (1 - Math.exp(-dt * 1.6))
    turn += ((automatic ? 0.65 : -command.strafe * 1.21) - turn) * (1 - Math.exp(-dt * 3.4))
    yaw += turn * dt
    const s = Math.sin(yaw),
      c = Math.cos(yaw)
    const vx = -s * speed,
      vz = -c * speed
    x += vx * dt
    z += vz * dt
    // Keep the launch in navigable water and the view clear of the pier.
    if (x > 10 || x < -21 || z > 17 || z < -20) {
      x = clamp(x, -21, 10)
      z = clamp(z, -20, 17)
      yaw += Math.PI
      speed = Math.abs(speed) * 0.48
      return
    }
    sea.follow(x, z)
    const h = (side: number, along: number) => sea.heightAt(x + c * side - s * along, z - s * side - c * along)!
    const bow = h(0, 2.12),
      stern = h(0, -2.12),
      port = h(-0.87, 0),
      starboard = h(0.87, 0)
    const response = 1 - Math.exp(-dt * 6.5)
    boat.position.set(x, boat.position.y + ((bow + stern + port + starboard) / 4 - boat.position.y) * response, z)
    const pitch = Math.atan2(bow - stern, 4.24) + 0.006 * speed
    const roll = Math.atan2(starboard - port, 1.74) + turn * speed * 0.025
    boat.rotation.set(
      boat.rotation.x + (pitch - boat.rotation.x) * response,
      yaw,
      boat.rotation.z + (roll - boat.rotation.z) * response,
      'YXZ',
    )
    // Sample the immersed V of the bow. Each face has its own draft and
    // velocity, including the lateral motion as the boat swings round.
    const contact = (side: number, along: number, draft: number, forward: number, radius: number) => {
      const rx = c * side - s * along,
        rz = -s * side - c * along
      const y = boat.position.y + Math.sin(boat.rotation.x) * along + Math.sin(boat.rotation.z) * side
      const out = Math.sign(side) * Math.sqrt(1 - forward * forward)
      sea.push(
        [x + rx, y - draft, z + rz],
        [vx + turn * rz, vz - turn * rx],
        [c * out - s * forward, -s * out - c * forward],
        radius,
        dt,
      )
    }
    for (const side of [-1, 1]) {
      contact(side * 0.135, 2.98, 0.39, 0.79, 0.74)
      contact(side * 0.58, 2.43, 0.48, 0.6, 0.83)
      contact(side * 0.91, 1.72, 0.53, 0.37, 0.84)
      if (speed < 0) contact(side * 0.69, -2.52, 0.42, -0.91, 0.8)
    }
    // The propeller wash is independent of the displaced bow wave.
    sea.wake(x + s * 2.7, z + c * 2.7, vx, vz, 1.11, dt, 0.43)
    orbit -= command.dx
    elevation = clamp(elevation + command.dy, 0.09, 1.37)
    const radius = range * Math.max(1, 0.83 / camera.aspect)
    camera.position.set(
      x + Math.sin(orbit) * radius * Math.cos(elevation),
      0.63 + radius * Math.sin(elevation),
      z + Math.cos(orbit) * radius * Math.cos(elevation),
    )
    camera.lookAt(x, 0.64, z)
  }
  select(initial)
  app.before = (time, dt) => {
    const command = input.sample(dt)
    if (scene < 2) sail(dt, command)
    else {
      walker.look(command.dx, command.dy)
      const { x, z } = walker
      walker.update(dt, command)
      walker.camera(camera, time)
      const pool = scene === 2 ? lake : scene === 5 ? sea : bath
      if (dt > 0 && walker.y < (pool.heightAt(walker.x, walker.z) ?? -Infinity))
        pool.wake(walker.x, walker.z, (walker.x - x) / dt, (walker.z - z) / dt, 0.31, dt)
    }
    if (scene === 2) return
    const rx = 24 + 0.57 * Math.sin(0.53 * time),
      rz = 1.36 + 0.44 * Math.sin(time * 0.74)
    const height = (x: number, z: number) => bath.heightAt(x, z)!
    ring.position.set(rx, height(rx, rz) + 0.025, rz)
    ring.rotation.set(
      Math.atan((height(rx, rz - 0.32) - height(rx, rz + 0.32)) / 0.64),
      0,
      Math.atan((height(rx + 0.32, rz) - height(rx - 0.32, rz)) / 0.64),
    )
  }
  if (query.has('inspect')) Object.assign(window, { runtime: app, tea: r, walker, boat })
  app.start()
}
function failed(error: unknown) {
  output.textContent = 'Could not load Tidewater. ' + String(error)
  console.error(error)
}
open(initialScene()).catch(failed)
