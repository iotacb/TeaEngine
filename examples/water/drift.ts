import { type TeaRuntime, type Walker, type ExplorerInput, type WaterVolume, type V3 } from '@tea-engine/core'
import { Ray, Vector3 } from 'three'
import {
  ballRadius,
  barHeight,
  deck,
  floatCount,
  floatSpan,
  laneX,
  poolDepth,
  poolLength,
  poolWidth,
  post,
  rail,
} from './drift-layout'
import { floatStudy } from './flotilla'

const el = (id: string) => document.getElementById(id)!
const pressed = (id: string, on: boolean) => el(id).setAttribute('aria-pressed', String(on))
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
const half = poolWidth / 2,
  end = poolLength / 2
const inside = (x: number, z: number, margin = 0) => Math.abs(x) < half - margin && Math.abs(z) < end - margin

/** Pool, weightless water and two sheer curtains in a separately lit room. */
export function startDrift(
  app: TeaRuntime,
  input: ExplorerInput,
  walker: Walker,
  canvas: HTMLCanvasElement,
  shortcut: (key: string) => void,
  signal: AbortSignal,
) {
  const r = app.renderer,
    { camera, cloth } = r
  Object.assign(r.look, {
    exposure: 1.05,
    contrast: 1.25,
    density: 0.0065,
    shafts: 2.15,
    split: 0.32,
    bloom: 0.041,
    wind: 0.82,
    flare: 0.35,
    grain: 0.004,
  })
  camera.far = 122
  camera.fov = camera.aspect < 0.82 ? 72 : 62
  camera.updateProjectionMatrix()
  const beyond = (x: number, z: number) => Math.max(Math.abs(x) - half, Math.abs(z) - end)
  const runoff = r.water.wetFloor({
    bounds: [-7.5, -12, 7.5, 12],
    cells: [150, 240],
    level: deck,
    rainRate: 0,
    evaporation: 0.049,
    elevation(x, z) {
      const gap = beyond(x, z)
      return gap < 0 ? null : gap < 0.2 ? 0.021 : gap < 0.36 ? 0.006 : 0
    },
    drain(x, z) {
      const gap = beyond(x, z)
      return gap >= 0.2 && gap < 0.36 ? 3.2 : 0
    },
  })
  const pool = r.water.add({
    center: [0, 0, 0],
    size: [poolWidth, poolLength],
    depth: poolDepth,
    resolution: app.mobile ? 156 : 220,
    swell: 0.046,
    direction: 0.83,
    speed: 2.33,
    damping: 1.04,
    color: [0.009, 0.122, 0.189],
    clarity: 8.7,
    refraction: 1.07,
    capillary: 1.14,
    projectedCaustics: 0.71,
    caustics: 1.36,
    causticReach: 11.9,
    bubbles: 1.62,
    spillTo: runoff,
  })
  const lane = Array.from({ length: floatCount }, (_, i) => r.actors.spawn(i % 10 < 2 ? 'coral' : 'ivory'))
  for (const marker of lane) marker.casts = false
  const ball = r.actors.spawn('ball')
  let study = new URLSearchParams(location.search).has('floats') ? floatStudy(r, pool, walker) : undefined
  pressed('toys', !!study)
  const velocity = new Vector3()
  let airborne = false,
    ballAge = 0
  for (const side of [-1, 1]) {
    cloth.add({
      top: [rail.x + (side * rail.width) / 4, rail.y, rail.z],
      size: [rail.width / 2, rail.y - deck - 0.114],
      segments: app.mobile ? [16, 22] : [24, 32],
      folds: 4,
      foldDepth: 0.062,
      wind: [side * 0.18, 0, 0.49],
      color: 0xb1e5df,
      trim: 0xffdfa1,
      opacity: 0.58,
      floor: deck,
      damping: 2.69,
    })
  }
  cloth.trackWalker(walker)
  let stopTrackingBall: (() => void) | undefined
  let touch = matchMedia('(pointer:coarse)').matches
  let night = false,
    diving = false,
    curtains = false,
    suspended = false,
    floating = false
  let glide: { x: number; y: number; z: number; elapsed: number } | undefined
  let core: WaterVolume | undefined
  let tick = 0,
    swim = 0,
    jetCredit = 0,
    swimCredit = 0
  function guide() {
    const walk = touch ? 'Left thumb to move' : 'WASD to move'
    el('guide').textContent = curtains
      ? touch
        ? 'Walk through  ·  Drag the fabric  ·  Tap Throw'
        : 'Walk through  ·  Drag the fabric  ·  E to throw  ·  C to return'
      : floating
        ? walk +
          (touch ? '  ·  Drag to look  ·  Deck to return' : '  ·  Drag to look  ·  V to return  ·  G to release')
        : diving
          ? walk +
            (touch
              ? '  ·  Drag to look  ·  Tap for bubbles'
              : '  ·  Drag to look  ·  Click for bubbles  ·  F to surface')
          : walk +
            (touch
              ? suspended
                ? '  ·  Drag the drop  ·  Tap to splash'
                : '  ·  Drag to look  ·  Tap the water'
              : suspended
                ? '  ·  Drag the drop  ·  Click to splash  ·  V to float  ·  H to hide'
                : '  ·  Drag to look  ·  Click to splash  ·  G to lift  ·  H to hide')
  }
  input.onTouch = () => {
    touch = true
    guide()
  }

  // The main body and the satellite drops use the same public lift API.
  // Repeatable positions keep a reset and the reduced scene in sync.
  function lift(on: boolean) {
    suspended = on
    tug = undefined
    guide()
    pressed('lift', on)
    el('lift').querySelector('span')!.textContent = on ? 'Release' : 'Lift water'
    if (!on) {
      if (floating) setFloat(false)
      for (const volume of pool.volumes) volume.release()
      return
    }
    const target: V3 = [laneX, 2.38, 0.33]
    if (core && pool.volumes.includes(core)) {
      for (const volume of pool.volumes) {
        volume.gravity = 0
        volume.hold(
          volume === core ? target : [volume.position[0], Math.max(1.4, volume.position[1]), volume.position[2]],
        )
      }
      return
    }
    core = pool.lift(laneX, 0.33, { radius: 1.56, submergence: 1.23, velocity: [0.74, 0.83, -0.35], target })
    const count = app.mobile ? 27 : 51
    for (let i = 0; i < count; i++) {
      const a = i * 2.39996,
        u = (i * 0.618034 + 0.3) % 1,
        v = (i * 0.754878 + 0.19) % 1
      const x = -0.4 + Math.cos(a) * (1.74 + 1.12 * u),
        z = 0.3 + Math.sin(a) * (1.96 + 2.32 * v)
      pool.lift(x, z, {
        radius: 0.023 + 0.098 * u ** 3 + (i % 13 === 0 ? 0.092 : 0),
        velocity: [0.32 * Math.sin(i), 1.2 * v, -0.24 * Math.cos(i)],
        target: [x, 0.59 + ((i * 0.56984) % 1) * 3.91, z],
      })
    }
  }

  function lighting(on: boolean) {
    night = on
    pressed('night', on)
    void r.setSky(on ? 'night' : 'default', reduced ? 0 : 1.26)
  }
  function dive(on: boolean) {
    diving = on
    if (on) {
      release()
      setFloat(false)
      curtains = false
      if (!inside(walker.x, walker.z, 0.55)) {
        walker.place({ x: 1.53, y: 0, z: 5.66, yaw: 0.33, pitch: -0.062 })
        swim = 0
      }
      const { x, z, yaw } = walker
      pool.aerate([x - 1.42 * Math.sin(yaw), -1.46, z - 1.42 * Math.cos(yaw)], 161, 0.83)
      pool.aerate([x - 2.67 * Math.sin(yaw), -1.66, z - 2.67 * Math.cos(yaw)], 102, 0.66)
    }
    pressed('curtain', curtains)
    pressed('dive', on)
    el('dive').querySelector('span')!.textContent = on ? 'Surface' : 'Dive'
    guide()
  }
  function setFloat(on: boolean) {
    floating = on
    glide = undefined
    pressed('float', on)
    el('float').querySelector('span')!.textContent = on ? 'Deck' : 'Float'
    guide()
  }
  function enter() {
    if (floating) {
      place(false)
      return
    }
    if (curtains) place(false)
    if (!suspended) lift(true)
    dive(false)
    input.reset()
    release()
    setFloat(true)
    swim = 0
    const { x, y, z } = camera.position
    glide = { x, y, z, elapsed: reduced ? 2 : 0 }
    // Approach to one side of the lane, with the rope above eye level.
    walker.yaw = Math.atan2(x + 1.01, z - 0.2)
    walker.pitch = -0.12
  }
  function place(atCurtain: boolean) {
    input.reset()
    setFloat(false)
    curtains = atCurtain
    ball.visible = false
    stopTrackingBall?.()
    swim = 0
    release()
    cloth.clear()
    const narrow = camera.aspect < 0.82
    walker.place(
      atCurtain
        ? { x: rail.x, y: deck, z: rail.z + (narrow ? 4.12 : 3.37), pitch: -0.084, yaw: 0 }
        : study
          ? { x: 5.35, y: deck, z: 10.01, pitch: narrow ? -0.303 : -0.29, yaw: narrow ? 0.81 : 0.55 }
          : {
              x: narrow ? -3.12 : -5.68,
              y: deck,
              z: narrow ? -9.87 : -6.83,
              pitch: narrow ? -0.145 : -0.083,
              yaw: narrow ? -2.884 : -2.575,
            },
    )
    walker.camera(camera, 0)
    camera.updateMatrixWorld()
    dive(false)
    r.resetHistory()
  }
  function reset() {
    tick = jetCredit = swimCredit = 0
    pool.clear()
    runoff.clear()
    place(false)
    lift(!reduced && !study)
    pool.prime(reduced ? 0.4 : 2.84)
    updateLane(0)
    study?.reset()
    if (night) lighting(false)
  }
  const normal = new Vector3(),
    next = new Vector3()
  function support(x: number, y: number, radius: number, z = rail.z) {
    const p = ball.position
    normal.set(p.x - x, p.y - y, p.z - z)
    const distance = normal.length()
    if (distance >= radius + ballRadius) return
    normal.normalize()
    p.addScaledVector(normal, radius + ballRadius - distance)
    const speed = -velocity.dot(normal)
    if (speed > 0) velocity.addScaledVector(normal, 1.59 * speed)
  }
  function fly(h: number) {
    const p = ball.position
    next.copy(p).addScaledVector(velocity, h)
    const hit = cloth.sweepSphere(p.toArray(), next.toArray(), ballRadius)
    if (hit) {
      normal.fromArray(hit.normal)
      p.fromArray(hit.center).addScaledVector(normal, 0.0005)
      const speed = -velocity.dot(normal)
      if (speed > 0) {
        // Transfer momentum to the loose fabric on both sides of a
        // split. The short tether near the rail gives a firmer rebound.
        const taut = Math.max(0, 1 - (rail.y - hit.point[1]) / 0.65)
        const push = normal
          .clone()
          .multiplyScalar(-1.36 * speed)
          .toArray()
        for (const sheet of cloth.sheets) sheet.impulse(hit.point, push, 0.68)
        velocity.addScaledVector(normal, (1.26 + 0.32 * taut) * speed).multiplyScalar(0.84)
      }
    } else p.copy(next)
    // The brass bar and its post extend past the pinned cloth.
    if (Math.abs(p.z - rail.z) <= ballRadius + 0.09) {
      support(Math.max(post - 0.075, Math.min(7.54, p.x)), barHeight, 0.035)
      support(post, Math.max(deck, Math.min(rail.y + 0.19, p.y)), 0.045)
      support(post, rail.y + 0.176, 0.084)
      const ring = Math.max(0, Math.min(12, Math.round(((p.x - post) * 12) / rail.width)))
      const angle = Math.atan2(p.z - rail.z, p.y - barHeight)
      support(
        post + (rail.width * ring) / 12,
        barHeight + 0.071 * Math.cos(angle),
        0.013,
        rail.z + 0.071 * Math.sin(angle),
      )
    }
  }
  function throwBall() {
    // A new throw starts at the hand. Forget the last pose so the
    // retrieval cannot push a curtain on the other side of the room.
    stopTrackingBall?.()
    stopTrackingBall = cloth.track(() =>
      ball.visible ? { center: ball.position.toArray(), radius: ballRadius } : undefined,
    )
    ball.visible = true
    airborne = true
    ballAge = 0
    camera.getWorldDirection(velocity).multiplyScalar(7.92)
    ball.position.copy(camera.position)
    ball.position.y -= 0.14
    // Sweep the short motion out of the hand as well, even up close.
    for (let i = 0; i < 10; i++) fly(0.061 / 7.92)
    velocity.y += 1.36
  }
  function moveBall(dt: number) {
    if (!ball.visible) return
    if ((ballAge += dt) > 13) {
      ball.visible = false
      return
    }
    const p = ball.position
    const steps = Math.ceil(dt * 120)
    for (let i = 0; i < steps; i++) {
      const h = dt / steps
      velocity.y -= 9.81 * h
      fly(h)
      if (suspended && core && pool.volumeAt(p.toArray()) === core) {
        // Transfer momentum to the lifted water and slow the ball.
        core.impulse([velocity.x * h * 0.27, velocity.y * h * 0.27, velocity.z * h * 0.27])
        velocity.multiplyScalar(Math.exp(-2.16 * h))
        velocity.y += 14.9 * h
      }
      for (const axis of ['x', 'z'] as const) {
        const edge = axis === 'x' ? 7.17 : 11.58
        if (Math.abs(p[axis]) > edge) {
          p[axis] = Math.sign(p[axis]) * edge
          velocity[axis] *= -0.62
        }
      }
      if (inside(p.x, p.z, 0.12)) {
        const height = pool.heightAt(p.x, p.z)!
        const wet = height + ballRadius - p.y
        if (wet > 0) {
          if (airborne && velocity.y < -0.65) {
            pool.disturb(p.x, p.z, Math.min(4, -velocity.y * 0.62), 0.39, 0.79)
            airborne = false
          }
          velocity.y += Math.min(0.5, wet) * 72 * h
          velocity.multiplyScalar(Math.exp(-4.2 * h))
        } else if (p.y > height + 0.27) airborne = true
      } else if (p.y < deck + ballRadius) {
        p.y = deck + ballRadius
        velocity.y = Math.abs(velocity.y) * 0.65
        velocity.x *= 0.91
        velocity.z *= 0.91
      }
    }
    ball.rotation.z -= dt * velocity.x * 3
    ball.rotation.x += dt * velocity.z * 3
  }

  const ray = new Ray()
  function pointer(e: PointerEvent) {
    camera.updateMatrixWorld()
    ray.origin.copy(camera.position)
    ray.direction
      .set((e.clientX / canvas.clientWidth) * 2 - 1, 1 - (e.clientY / canvas.clientHeight) * 2, 0.5)
      .unproject(camera)
      .sub(camera.position)
      .normalize()
    return ray
  }
  type Grab = NonNullable<ReturnType<typeof cloth.pick>> & { id: number; start: Vector3 }
  let grab: Grab | undefined, tap: PointerEvent | undefined
  let tug: { id: number; distance: number; offset: Vector3; target: Vector3 } | undefined
  function release() {
    if (grab) grab.cloth.unpin(grab.column, grab.row)
    grab = undefined
    tug = undefined
    tap = undefined
  }
  input.onRelease = release
  canvas.addEventListener(
    'pointerdown',
    e => {
      if (grab || tug || e.button !== 0) return
      if (e.pointerType !== 'mouse' && e.clientX < canvas.clientWidth * 0.44) {
        tap = e
        return
      }
      const hit = cloth.pick(pointer(e), 6)
      if (!hit && !floating && !diving && suspended && core && !core.contains(camera.position.toArray())) {
        const centre = new Vector3(...core.position)
        const nearest = ray.closestPointToPoint(centre, handle)
        if (core.contains(nearest.toArray())) {
          // Keep the grab offset so a click near a silhouette never
          // snaps the middle of the water to the pointer.
          e.stopImmediatePropagation()
          canvas.setPointerCapture(e.pointerId)
          tap = e
          tug = {
            id: e.pointerId,
            distance: ray.origin.distanceTo(nearest),
            offset: centre.clone().sub(nearest),
            target: centre,
          }
          return
        }
      }
      if (
        !hit ||
        hit.cloth.pinned(hit.column, hit.row) ||
        !walker.map.clear(camera.position.toArray(), hit.point)
      ) {
        tap = e
        return
      }
      // Only steal the look gesture when the actual deformed mesh was hit.
      e.stopImmediatePropagation()
      canvas.setPointerCapture(e.pointerId)
      grab = { ...hit, id: e.pointerId, start: new Vector3(...hit.point) }
      hit.cloth.pin(hit.column, hit.row)
    },
    { signal, capture: true },
  )
  const handle = new Vector3()
  canvas.addEventListener(
    'pointermove',
    e => {
      if (tug?.id === e.pointerId) {
        if (tap && Math.hypot(e.clientX - tap.clientX, e.clientY - tap.clientY) <= 6) return
        tap = undefined
        const target = pointer(e).at(tug.distance, tug.target).add(tug.offset)
        target.x = Math.max(-2.2, Math.min(2.2, target.x))
        target.y = Math.max(-0.55, Math.min(4.4, target.y))
        target.z = Math.max(-5, Math.min(5, target.z))
        return
      }
      if (grab?.id !== e.pointerId) return
      const { column, row, cloth, distance, start } = grab
      pointer(e).at(distance, handle).sub(start).clampLength(0, 1.12).add(start)
      cloth.pin(column, row, handle.toArray())
    },
    { signal },
  )
  canvas.addEventListener(
    'pointerup',
    e => {
      if (tug?.id === e.pointerId) tug = undefined
      if (grab?.id === e.pointerId) {
        release()
        return
      }
      if (!tap || tap.pointerId !== e.pointerId || Math.hypot(e.clientX - tap.clientX, e.clientY - tap.clientY) > 6)
        return
      tap = undefined
      const { origin: p, direction: d } = pointer(e)
      if (diving) {
        const q = ray.at(1.5, handle)
        pool.aerate([q.x, Math.min(q.y, pool.level - 0.24), q.z], 55, 0.31)
        return
      }
      if (suspended && core) {
        const centre = new Vector3(...core.position)
        const nearest = ray.closestPointToPoint(centre, handle)
        if (core.contains(nearest.toArray())) {
          core.impulse([d.x * 2.3, 0.96, d.z * 2.3])
          return
        }
      }
      if (d.y >= -0.01) return
      let dist = (pool.level - p.y) / d.y
      for (let i = 0; i < 3; i++) {
        const h = pool.heightAt(p.x + d.x * dist, p.z + d.z * dist)
        if (h === undefined) return
        dist = (h - p.y) / d.y
      }
      if (dist > 0) pool.disturb(p.x + d.x * dist, p.z + d.z * dist, 4.2, 0.43, 0.84)
    },
    { signal },
  )
  for (const name of ['lostpointercapture', 'pointercancel'] as const)
    canvas.addEventListener(
      name,
      e => {
        if (e.pointerId === grab?.id || e.pointerId === tug?.id) release()
      },
      { signal },
    )

  const controls: Record<string, () => void> = {
    KeyG: () => lift(!suspended),
    KeyV: enter,
    KeyF: () => dive(!diving),
    KeyC: () => place(!curtains),
    KeyE: throwBall,
    KeyT: () => {
      if (study) {
        study.dispose()
        study = undefined
      } else {
        study = floatStudy(r, pool, walker)
        study.reset()
        if (suspended) lift(false)
      }
      pressed('toys', !!study)
      r.resetHistory()
    },
    KeyN: () => lighting(!night),
    KeyR: reset,
  }
  for (const [id, key] of Object.entries({
    lift: 'KeyG',
    float: 'KeyV',
    dive: 'KeyF',
    curtain: 'KeyC',
    throw: 'KeyE',
    toys: 'KeyT',
    night: 'KeyN',
    reset: 'KeyR',
  }))
    input.bind(el(id), controls[key])
  input.onAction = key => {
    if (controls[key]) controls[key]()
    else shortcut(key)
  }

  const heights = new Float32Array(floatCount + 1)
  const speeds = new Float32Array(floatCount + 1)
  function updateLane(dt: number) {
    // Let the rope carry some momentum across the impact cavity. Tension
    // shares short waves between floats, and buoyancy brings them back.
    const rise = core && pool.volumes.includes(core) ? Math.max(0, core.position[1] - pool.level) : 0
    const point = (i: number): V3 => {
      const z = i * floatSpan - end
      const w = Math.exp(-0.097 * (z - (core?.position[2] ?? 0)) ** 2)
      const x = laneX + 0.039 * Math.sin(z * 1.41 + tick * 0.82) + ((core?.position[0] ?? laneX) - laneX) * w
      const target = (pool.heightAt(x, z) ?? pool.level) + 0.032 + w * rise
      if (!dt) {
        heights[i] = target
        speeds[i] = 0
      } else {
        const tension = i && i < floatCount ? heights[i - 1] + heights[i + 1] - 2 * heights[i] : 0
        speeds[i] = (speeds[i] + dt * (122 * (target - heights[i]) + 225 * tension)) / (1 + 13.7 * dt)
      }
      return [x, heights[i], z]
    }
    let a = point(0)
    for (let i = 0; i < floatCount; i++) {
      const b = point(i + 1),
        marker = lane[i]
      marker.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2)
      marker.rotation.set(-Math.atan2(b[1] - a[1], floatSpan), Math.atan2(b[0] - a[0], floatSpan), 0)
      marker.scale.z = Math.hypot(b[1] - a[1], b[0] - a[0], floatSpan) / floatSpan
      a = b
    }
    for (let i = 0; i <= floatCount; i++) heights[i] += speeds[i] * dt
  }

  reset()
  app.before = (time, dt) => {
    tick += dt
    const command = input.sample(dt)
    walker.look(command.dx, command.dy)
    const { x, z } = walker
    walker.update(dt, command)
    if (command.forward || command.strafe) glide = undefined
    if (glide && core) {
      const t = Math.min(1, (glide.elapsed += dt) / 1.94)
      const f = t * t * (3 - 2 * t)
      walker.x = glide.x + (core.position[0] - 0.49 - glide.x) * f
      walker.z = glide.z + (core.position[2] - 0.16 - glide.z) * f
    }
    walker.camera(camera, time)
    const edge = Math.min(half - Math.abs(walker.x), end - Math.abs(walker.z))
    const wet = edge > 0.22
    if (edge < 0.53 && diving) dive(false)
    if (!wet && floating && !glide) setFloat(false)
    const target = wet ? (diving ? 1 : 0.49) : 0
    swim += (target - swim) * (1 - Math.exp(-dt * (wet ? 4.4 : 10)))
    swim = Math.min(swim, Math.max(0, (edge - 0.08) * 1.26))
    const surface = pool.heightAt(walker.x, walker.z) ?? pool.level
    if (floating && core) {
      const h = core.position[1] - 0.37
      if (glide) {
        const t = Math.min(1, glide.elapsed / 1.94)
        camera.position.y = glide.y + (h - glide.y) * t * t * (3 - 2 * t)
        if (t === 1) glide = undefined
      } else camera.position.y = h
    } else camera.position.y += (surface - 2.89) * swim
    if (wet && !floating) {
      const moving = Math.hypot(walker.x - x, walker.z - z)
      if (dt > 0 && moving > 0.001)
        pool.wake(walker.x, walker.z, (walker.x - x) / dt, (walker.z - z) / dt, 0.48, dt, 0.66)
      if (diving && (swimCredit += dt) > 0.53) {
        swimCredit = 0
        const yaw = walker.yaw + Math.sin(tick * 2.7) * 0.32
        pool.aerate([walker.x - 1.24 * Math.sin(yaw), -1.71, walker.z - 1.24 * Math.cos(yaw)], 15, 0.27)
      }
    }
    if ((jetCredit += dt) > 0.11) {
      jetCredit -= 0.11
      for (const side of [-1, 1])
        for (const z of [-4.6, 4.6]) pool.aerate([side * 3.35, -poolDepth + 0.063, z], 2, 0.123)
    }
    if (suspended && core) {
      if (tug && !tap) {
        const point = tug.target.toArray()
        core.hold(point)
        // A damped pull lets the weight and stretch follow the hand.
        // Release the pointer to let the usual floating spring take over.
        const force = (i: number) => (25 * (point[i] - core!.position[i]) - 6.3 * core!.velocity[i]) * dt
        core.impulse([force(0), force(1), force(2)])
      } else
        core.hold([
          laneX + 0.22 * Math.sin(tick * 0.75),
          2.31 + 0.21 * Math.sin(tick * 1.21),
          0.33 + 0.36 * Math.sin(tick * 0.59),
        ])
      for (let i = 1; i < pool.volumes.length; i++) {
        const drop = pool.volumes[i]
        if (Math.floor((tick - dt + i) / 3) < Math.floor((tick + i) / 3))
          drop.impulse([0.19 * Math.sin(i), 0.29 * Math.cos(i + tick), 0.23 * Math.sin(tick)])
      }
    }
    if (dt) updateLane(Math.min(1 / 24, dt))
    if (dt) study?.update(tick, dt)
    moveBall(dt)
  }
  return reset
}
