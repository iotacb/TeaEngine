import type { TeaRenderer, WaterSurface, Walker } from '@tea-engine/core'
import { ballRadius, laneX, poolLength, poolWidth } from './drift-layout'

// Rest positions in the two lanes. The spring keeps the comparison view
// repeatable after a swimmer or a travelling wave pushes a toy away.
const layout: [string, number, number, number][] = [
  ['sunball', -2.66, -6.8, 0.47],
  ['buoy', 1.64, -5.7, -0.6],
  ['mint', -1.74, -4.76, 0.18],
  ['ball', 2.92, -3.52, -0.89],
  ['pink', 1.43, -2.34, 1.4],
  ['pink', -2.48, -1.55, 1.4],
  ['sunball', -1.3, -0.56, 0.82],
  ['lounger', 2.59, 0.08, -0.42],
  ['ball', -1.37, 1.42, 0.37],
  ['buoy', -2.61, 2.38, -0.16],
  ['mint', 1.18, 3.04, 0.45],
  ['whale', -2.1, 4.26, -0.35],
  ['sunball', 1.51, 4.96, -0.38],
  ['crocodile', 1.38, 6.55, -0.27],
  ['lounger', -2.03, 6.78, 0.53],
  ['crystal', 2.86, 7.61, 0.63],
]

// A few circles along the waterline distinguish a side push on the tail
// from a head-on impact. Include the tips of the flukes and webbed feet.
type Section = [forward: number, radius: number, sideways?: number]
const hulls: Record<string, Section[]> = {
  whale: [
    [-0.9, 0.26, -0.24],
    [-0.9, 0.26, 0.24],
    [-0.47, 0.24],
    [0, 0.34],
    [0.015, 0.21, -0.47],
    [0.015, 0.21, 0.47],
    [0.4, 0.32],
    [0.72, 0.24],
  ],
  crocodile: [
    [-0.92, 0.18, 0.13],
    [-0.64, 0.17],
    [-0.29, 0.29],
    [0, 0.3],
    [0.25, 0.285],
    [0.57, 0.22],
    [0.86, 0.19],
  ],
  lounger: [
    [-0.56, 0.42],
    [0, 0.42],
    [0.56, 0.42],
  ],
}
for (const s of [-1, 1]) for (const end of [-1, 1]) hulls.crocodile.push([end * 0.375, 0.15, s * 0.43])

export function floatStudy(r: TeaRenderer, pool: WaterSurface, walker: Walker) {
  const items = layout.map(([model, x, z, yaw]) => {
    const actor = r.actors.spawn(model)
    actor.pickable = false
    const ball = model === 'ball' || model === 'sunball'
    const long = model in hulls
    const radius = ball ? ballRadius : long ? 0.93 : model === 'crystal' ? 0.55 : 0.505
    const lift = ball ? 0.134 : model === 'whale' ? 0.092 : model === 'crocodile' ? 0.057 : long ? 0.031 : 0.039
    const shape = hulls[model] ?? [[0, radius]]
    const parts = shape.map(([forward, r, side = 0]) => ({ forward, r, side, x: 0, z: 0 }))
    return {
      actor,
      x,
      z,
      yaw,
      radius,
      ball,
      long,
      lift,
      parts,
      vx: 0,
      vz: 0,
      turn: 0,
      spin: 0,
      slopeX: 0,
      slopeZ: 0,
    }
  })
  type Toy = (typeof items)[number]
  const at = (x: number, z: number) => pool.heightAt(x, z) ?? pool.level
  const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

  function confine(item: Toy) {
    // Leave room for the wall ladders and the wandering lane rope.
    // Pitch and bank can carry the raised snout or flukes past the
    // waterline footprint in steep waves.
    const extra = item.long ? 0.08 : 0
    const edge = poolWidth * 0.5 - 0.39,
      end = poolLength * 0.5 - 0.07 - extra
    const left = item.x < laneX ? -edge : laneX + 0.16 + extra
    const right = item.x < laneX ? laneX - 0.16 - extra : edge
    const p = item.actor.position
    for (const part of item.parts) {
      p.x = clamp(p.x, left + part.r - part.x, right - part.r - part.x)
      p.z = clamp(p.z, -end + part.r - part.z, end - part.r - part.z)
    }
  }

  // The spring alone lags behind a fast swimmer. Keep a little space
  // around the camera, handing the closing speed to the vinyl. Underwater
  // the swimmer can pass beneath the hull and surface on the other side.
  function pushAside(item: Toy, contact: number, dt: number) {
    const p = item.actor.position
    for (const part of item.parts) {
      const dx = p.x + part.x - walker.x,
        dz = p.z + part.z - walker.z
      const reach = (part.r + 0.26) * contact
      const distance2 = dx * dx + dz * dz
      if (distance2 >= reach * reach) continue
      const d = Math.sqrt(distance2)
      const nx = d ? dx / d : 1,
        nz = d ? dz / d : 0
      const depth = reach - d
      p.x += nx * depth
      p.z += nz * depth
      const speed = item.vx * nx + item.vz * nz
      const impulse = clamp(depth / dt - speed, 0, 3) * 0.72
      item.vx += nx * impulse
      item.vz += nz * impulse
      item.spin = clamp(item.spin + 0.6 * impulse * (part.z * nx - part.x * nz), -1.8, 1.8)
    }
  }

  function separate(a: Toy, b: Toy) {
    const p = a.actor.position,
      q = b.actor.position
    if (Math.abs(p.x - q.x) > 2.4 || Math.abs(p.z - q.z) > 2.4) return
    let depth = 0,
      nx = 0,
      nz = 0
    for (const u of a.parts)
      for (const v of b.parts) {
        const dx = p.x + u.x - q.x - v.x,
          dz = p.z + u.z - q.z - v.z
        const d = Math.hypot(dx, dz)
        if (u.r + v.r - d > depth) {
          depth = u.r + v.r - d
          nx = d > 0 ? dx / d : 1
          nz = d > 0 ? dz / d : 0
        }
      }
    if (!depth) return
    const share = b.radius / (a.radius + b.radius)
    p.x += nx * depth * share
    p.z += nz * depth * share
    q.x -= nx * depth * (1 - share)
    q.z -= nz * depth * (1 - share)
    const impact = Math.max(0, (b.vx - a.vx) * nx + (b.vz - a.vz) * nz) * 1.32
    a.vx += nx * impact * share
    a.vz += nz * impact * share
    b.vx -= nx * impact * (1 - share)
    b.vz -= nz * impact * (1 - share)
  }

  function update(time: number, dt: number) {
    const eye = r.camera.position.y - at(walker.x, walker.z)
    const contact = dt > 0 ? clamp((eye + 0.96) / 0.61, 0, 1) : 0
    for (const item of items) {
      const { actor, x, z, yaw, long, radius } = item
      const p = actor.position
      const heading = yaw + item.turn + 0.11 * Math.sin(time * 0.67 + x)
      const sin = Math.sin(heading),
        cos = Math.cos(heading)
      actor.rotation.y = heading
      let push = 0,
        ux = 0,
        uz = 0,
        torque = 0
      for (const part of item.parts) {
        part.x = sin * part.forward + cos * part.side
        part.z = cos * part.forward - sin * part.side
        const ax = p.x + part.x - walker.x,
          az = p.z + part.z - walker.z,
          d = Math.hypot(ax, az)
        const force = 17 * ((part.r + 0.43) * contact - d)
        if (force > push) {
          push = force
          ux = d > 0 ? ax / d : cos
          uz = d > 0 ? az / d : -sin
          torque = part.z * ux - part.x * uz
        }
      }
      if (dt > 0) {
        const vx = 1.34 * (x - p.x) - 2.4 * item.slopeX + 0.15 * Math.sin(0.85 * time + z)
        const vz = 1.34 * (z - p.z) - 2.4 * item.slopeZ + 0.13 * Math.cos(0.74 * time + x)
        const drag = Math.exp(-1.28 * dt)
        item.vx = (item.vx + dt * (vx + push * ux)) * drag
        item.vz = (item.vz + dt * (vz + push * uz)) * drag
        p.x += dt * item.vx
        p.z += dt * item.vz
        if (push > 0) pool.wake(p.x, p.z, item.vx, item.vz, radius, dt, 0.55)
        item.spin = (item.spin + dt * (push * torque - 1.3 * item.turn)) * drag
        item.turn += dt * (item.spin + (long ? 0 : item.vx * 0.67 + item.vz * 0.31))
      }
    }
    // A second sweep settles contacts against a wall or a neighbouring toy.
    for (let n = 0; n < 2; n++) {
      for (let i = 0; i < items.length; i++) {
        for (let j = 0; j < i; j++) separate(items[i], items[j])
      }
      for (const item of items) {
        if (contact) pushAside(item, contact, dt)
        confine(item)
      }
    }
    // Solve buoyancy at the settled position. A shove can move a hull
    // across a whole crest in one frame, especially when surfacing.
    for (const item of items) {
      const { actor, yaw, ball, long, radius } = item
      const p = actor.position,
        heading = actor.rotation.y
      const sin = Math.sin(heading),
        cos = Math.cos(heading)
      // Sample the waves along the long and short axes of the moving toy.
      const a = radius * 0.64,
        b = long ? 0.24 : a
      const nose = at(p.x + a * sin, p.z + a * cos),
        tail = at(p.x - a * sin, p.z - a * cos)
      const right = at(p.x + b * cos, p.z - b * sin),
        left = at(p.x - b * cos, p.z + b * sin)
      const pitch = (nose - tail) / (2 * a),
        bank = (right - left) / (2 * b)
      const dx = pitch * sin + bank * cos,
        dz = pitch * cos - bank * sin
      item.slopeX = dx
      item.slopeZ = dz
      const h = at(p.x, p.z)
      p.y =
        (ball ? h : long ? (nose + tail + left + right + 2 * h) / 6 : (nose + tail + left + right) / 4) + item.lift
      const roll = ball ? 1.31 * Math.sin(yaw + item.turn) + 0.29 * time : 0
      actor.rotation.set(clamp(-dz, -0.38, 0.38) + roll, heading, clamp(dx, -0.38, 0.38) + (ball ? yaw : 0), 'ZXY')
    }
  }
  function reset() {
    for (const item of items) {
      item.actor.position.set(item.x, pool.level, item.z)
      item.vx = item.vz = item.turn = item.spin = 0
    }
    update(0, 0)
  }
  function dispose() {
    for (const item of items) r.actors.despawn(item.actor)
  }
  return { reset, update, dispose }
}
