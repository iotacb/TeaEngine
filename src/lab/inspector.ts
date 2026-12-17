import {
  CollisionMap,
  ExplorerInput,
  TeaRuntime,
  Walker,
  channels,
  isWeather,
  download,
  type Channel,
  type Tier,
  type Look,
  type TeaRenderer,
  type AssetReader,
  type Startup,
} from '../engine/index'
import { clamp } from '../engine/math'
import logo from '../../assets/TeaEngine-dark.svg'
import shell from './inspector.html?raw'
import style from './lab.css?inline'
import { LookEditor } from './look-editor'
import { attachFinishEditor } from './finish-editor'
export { attachFinishEditor }
export { readPreset } from './presets'

export type Viewpoint = [x: number, y: number, z: number, pitch: number, yaw: number, flash?: boolean]
export interface InspectorOptions {
  world: string
  backend?: Startup['backend']
  output?: Startup['output']
  /** One or more starting positions, specified at foot height. */
  viewpoints: Record<string, Viewpoint>
  title?: string
  base?: string
  read?: AssetReader
  skies?: Record<string, string>
  look?: Partial<Look>
  fov?: number
  /** Add your actors or local lights. The returned function runs before each draw. */
  setup?: (renderer: TeaRenderer) => void | ((time: number, dt: number) => void)
}

const layers: Record<Channel, [string, string]> = {
  indirect: [
    'Bounce light',
    'Diffuse irradiance from the sky and sunlit surfaces, sampled from lightmaps and volume probes.',
  ],
  albedo: ['Base color', 'Surface color with weathering applied, before any lighting.'],
  normal: ['World normals', 'RGB encodes the X, Y and Z directions of each surface after normal mapping.'],
  sun: ['Direct sunlight', 'The sun’s diffuse and specular contribution after shadow filtering.'],
  shadow: ['Sun visibility', 'White areas see the sun. Black areas fall in shadow.'],
  specular: ['Reflections', 'Highlights from wet surfaces and the room’s reflection probes.'],
  roughness: ['Roughness', 'Smooth surfaces appear dark. Rough surfaces appear light.'],
  source: [
    'Light sources',
    'Teal marks surfaces with their own lightmap. Amber marks surfaces lit by the probe volume.',
  ],
  ao: ['Occlusion', 'Baked contacts and screen-space occlusion darken the areas where surfaces meet.'],
  air: ['Light shafts', 'Light scattered between the camera and the first surface along each ray.'],
  depth: ['Depth', 'Logarithmic camera depth from near black to distant white.'],
  metalness: ['Metalness', 'White marks bare conductor. Paint, stone and exposed oxides appear dark.'],
  wetness: ['Wetness', 'Water film and local puddle coverage after masking.'],
  clearcoat: ['Clearcoat', 'White marks the strongest clear coating over the base material.'],
}
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const params = new URLSearchParams(location.search)
function choose(id: string, options: Record<string, string>, onChange: (name: string) => void) {
  const menu = el<HTMLSelectElement>(id)
  for (const [key, name] of Object.entries(options)) menu.add(new Option(name, key))
  const start = params.get(id)
  if (start && Object.hasOwn(options, start)) menu.value = start
  menu.onchange = () => {
    onChange(menu.value)
    menu.blur()
  }
  onChange(menu.value)
  return menu
}
/** Mount an entire, optional inspection page. Nothing here is loaded by the
 * engine's normal browser entry. Call dispose before mounting a new world. */
export async function inspectWorld(options: InspectorOptions) {
  const { world, viewpoints } = options
  if (!Object.keys(viewpoints).length) throw Error('Provide at least one viewpoint')
  const root = document.createElement('div')
  root.id = 'tea-inspector'
  const css = document.createElement('style')
  css.textContent = style
  root.innerHTML = shell
  root.querySelector<HTMLImageElement>('.brand img')!.src = logo
  root.prepend(css)
  document.body.appendChild(root)
  const view = el<HTMLCanvasElement>('view'),
    loading = el('loading')
  const main = root.querySelector('main')!
  const link = el<HTMLAnchorElement>('open-game')
  if (options.title) link.firstChild!.textContent = 'Play ' + options.title + ' '
  const initial = params.get('sky')
  let app: TeaRuntime
  try {
    app = await TeaRuntime.create(view, {
      world,
      base: options.base,
      read: options.read,
      inspectable: true,
      backend: options.backend ?? (params.has('webgl') ? 'webgl2' : params.has('webgpu') ? 'webgpu' : 'auto'),
      output: options.output ?? (params.has('hdr') ? 'hdr' : params.has('sdr') ? 'sdr' : 'auto'),
      sky: initial && Object.hasOwn(options.skies ?? {}, initial) ? initial : 'default',
      progress: q => {
        loading.textContent = 'Opening lightmaps · ' + Math.round(q * 100) + '%'
      },
    })
  } catch (error) {
    loading.textContent = 'Could not load the inspector. ' + String(error)
    throw error
  }
  const r = app.renderer
  if (options.look) Object.assign(r.look, options.look)
  const step = options.setup?.(r)
  const config = r.content.world.config
  const available = ['default', ...Object.keys(config.skies ?? {}).filter(id => id !== config.overcast)]
  const skies = Object.fromEntries(
    available.map(name => [name, options.skies?.[name] ?? (name === 'default' ? 'Default' : name)]),
  )
  r.camera.fov = options.fov ?? 66
  r.camera.updateProjectionMatrix()
  const walker = new Walker(new CollisionMap(r.content.world.colliders), { x: 0, y: 0, z: 0, pitch: 0, yaw: 0 })
  walker.motion = 0
  const input = new ExplorerInput(view, el('stick'))
  input.captureTab = false
  const flash = el('flash'),
    track = el('split'),
    grip = el('grip'),
    compare = el('compare')
  const torch = (on: boolean) => {
    r.flash = Number(on)
    flash.setAttribute('aria-pressed', String(on))
  }
  input.bind(flash, () => torch(!r.flash))
  choose('scene', Object.fromEntries(Object.keys(viewpoints).map(k => [k, k])), label => {
    const [x, y, z, pitch, yaw, lamp = false] = viewpoints[label]
    walker.place({ x, y, z, pitch, yaw })
    torch(lamp)
    r.resetHistory()
  })
  choose('pass', Object.fromEntries(Object.keys(channels).map(k => [k, layers[k as Channel][0]])), key => {
    r.channel = key as Channel
    const [name, info] = layers[r.channel]
    el('left').textContent = name
    el('info').textContent = info
    r.resetHistory()
  })
  choose(
    'tier',
    { auto: 'Automatic', compact: 'Compact', balanced: 'Balanced', high: 'High', ultra: 'Ultra' },
    q => {
      if (q !== app.quality) app.choose(q as Tier)
    },
  )
  const message = el('sky-message')
  r.environment.weather.lightning = !matchMedia('(prefers-reduced-motion: reduce)').matches
  skies['@day'] = 'Day cycle'
  const sky = choose('sky', skies, async id => {
    message.hidden = false
    message.textContent = 'Loading light…'
    try {
      if (await (id === '@day' ? r.setDayCycle(60) : r.setSky(id))) message.hidden = true
    } catch {
      sky.value = r.sky
      message.textContent = 'Couldn’t load that light. Try again.'
    }
  })
  const weather = choose(
    'weather',
    { clear: 'Clear', cloudy: 'Cloudy', rain: 'Rain', thunderstorm: 'Thunderstorm' },
    async id => {
      if (!isWeather(id)) return
      try {
        await r.setWeather(id, 2.4)
      } catch {
        weather.value = r.environment.weather.preset
        message.hidden = false
        message.textContent = 'Couldn’t load that weather. Try again.'
      }
    },
  )
  let lastSplit = 0.5
  function move(x: number) {
    const limit = Math.min(0.14, 24 / innerWidth)
    const v = clamp(x, 0, 1)
    if (v > 0 && v < 1) lastSplit = v
    r.divider = v
    track.style.left = clamp(v, limit, 1 - limit) * 100 + '%'
    track.classList.toggle('extreme', v < limit || v > 1 - limit)
    grip.setAttribute('aria-valuenow', String(Math.round(v * 100)))
    el('left').hidden = v * innerWidth < el('left').textContent!.length * 7.7 + 64
    el('right').hidden = (1 - v) * innerWidth < 154
    compare.setAttribute('aria-pressed', String(v > 0))
  }
  move(0.5)
  input.bind(compare, () => move(r.divider > 0 ? 0 : lastSplit))
  const drag = (e: PointerEvent) => move(e.clientX / innerWidth)
  grip.onpointerdown = e => {
    e.preventDefault()
    grip.focus({ preventScroll: true })
    grip.setPointerCapture(e.pointerId)
    drag(e)
  }
  grip.onpointermove = e => {
    if (grip.hasPointerCapture(e.pointerId)) drag(e)
  }
  grip.onkeydown = e => {
    const to: Record<string, number> = {
      ArrowLeft: r.divider - 0.05,
      ArrowRight: r.divider + 0.05,
      Home: 0,
      End: 1,
    }
    if (Object.hasOwn(to, e.key)) {
      e.preventDefault()
      move(to[e.key])
    }
  }
  const resize = () => move(r.divider)
  window.addEventListener('resize', resize)
  const editor = new LookEditor(main, r, input, move, world)
  const surfaces = r.finishes.names.length
    ? attachFinishEditor(r, { parent: main, open: params.has('materials') })
    : undefined
  const save = el<HTMLButtonElement>('capture')
  input.bind(save, async () => {
    if (save.disabled) return
    save.disabled = true
    const name = 'tea-' + r.sky + '-' + r.channel + '-' + Date.now() + '.png'
    let print: HTMLCanvasElement | undefined
    try {
      print = await r.renderStill()
      const blob = await new Promise<Blob | null>(resolve => print!.toBlob(resolve, 'image/png'))
      if (!blob) throw Error('Could not encode frame')
      const url = URL.createObjectURL(blob)
      download(url, name)
      setTimeout(() => URL.revokeObjectURL(url), 4000)
    } catch {
      message.hidden = false
      message.textContent = 'Couldn’t save the frame. Try again.'
    } finally {
      if (print) print.width = print.height = 1
      save.disabled = false
    }
  })
  const touch = matchMedia('(pointer:coarse)').matches
  document.querySelector('.help')!.textContent = touch
    ? 'Move with your left thumb · Look with your right'
    : 'WASD to walk  ·  Drag to look  ·  B to compare  ·  T to adjust  ·  F for flashlight'
  input.onAction = code => {
    if (editor.handle(code)) return
    if (code === 'KeyF') flash.click()
    if (code === 'KeyB') compare.click()
    if (code === 'KeyK') {
      weather.selectedIndex = (weather.selectedIndex + 1) % weather.length
      weather.dispatchEvent(new Event('change'))
    }
    if (code === 'KeyL' && !sky.disabled) {
      sky.value = available[(available.indexOf(sky.value) + 1) % available.length]
      sky.dispatchEvent(new Event('change'))
    }
  }
  input.resume(false)
  app.before = (time, dt) => {
    const data = input.sample(dt)
    walker.look(data.dx, data.dy)
    walker.update(dt, data)
    walker.camera(r.camera, time)
    if (step) step(time, dt)
  }
  let report = -1
  app.after = time => {
    if (!loading.hidden) {
      report = time + 0.41
      main.hidden = false
      loading.hidden = true
    }
    if (time > report) {
      report = time + 0.42
      const { resolution, calls, triangles } = r.stats
      el('report').textContent =
        (r.environment.clock.daySeconds
          ? new Date(Math.floor(r.environment.clock.hour * 3600000)).toISOString().slice(11, 16) + ' · '
          : '') +
        Math.round(app.fps) +
        ' FPS · ' +
        resolution.join('×') +
        ' · ' +
        calls +
        ' draws · ' +
        Math.round(triangles / 1000) +
        'k tris · ' +
        (r.backend === 'webgpu' ? 'WebGPU' : 'WebGL 2') +
        ' ' +
        r.output.toUpperCase()
    }
  }
  if (params.has('inspect')) Object.assign(window, { runtime: app, tea: r, walker })
  app.start()
  return {
    runtime: app,
    walker,
    input,
    dispose() {
      window.removeEventListener('resize', resize)
      editor.dispose()
      surfaces?.dispose()
      input.dispose()
      app.dispose()
      root.remove()
    },
  }
}
