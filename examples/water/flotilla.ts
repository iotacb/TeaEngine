import type { TeaRenderer, WaterSurface, Walker } from '@tea-engine/core'
import { poolLength, poolWidth } from './drift-layout'

// Rest positions in the two lanes. The spring keeps the comparison view
// repeatable after a swimmer or a travelling wave pushes a toy away.
const layout: [string, number, number, number][] = [
  ['sunball', -2.66, -6.8, 0.47],
  ['buoy', 1.64, -5.7, -0.6],
  ['mint', -1.74, -4.76, 0.18],
  ['ball', 2.92, -3.52, -0.89],
  ['pink', -2.48, -1.55, 1.4],
  ['sunball', -1.3, -0.56, 0.82],
  ['lounger', 2.59, 0.08, -0.42],
  ['buoy', -2.61, 2.38, -0.16],
  ['mint', 1.18, 3.04, 0.45],
  ['ball', -1.76, 4.32, 0.37],
  ['pink', 2.36, 5.18, 1.16],
  ['sunball', 0.63, 6.1, -0.38],
  ['lounger', -2.03, 6.78, 0.53],
]

export function floatStudy(r: TeaRenderer, pool: WaterSurface, walker: Walker) {
  const items = layout.map(([model, x, z, yaw]) => {
    const actor = r.actors.spawn(model)
    actor.pickable = false
    const ball = model === 'ball' || model === 'sunball'
    const radius = ball ? 0.24 : model === 'lounger' ? 0.93 : 0.5
    return { actor, x, z, yaw, radius, ball, vx: 0, vz: 0, turn: 0 }
  })
  const at = (x: number, z: number) => pool.heightAt(x, z) ?? pool.level
  const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
  function update(time: number, dt: number) {
    for (const item of items) {
      const { actor, x, z, yaw, ball, radius } = item
      const p = actor.position
      const a = radius * 0.64
      const dx = (at(p.x + a, p.z) - at(p.x - a, p.z)) / (2 * a)
      const dz = (at(p.x, p.z + a) - at(p.x, p.z - a)) / (2 * a)
      if (dt > 0) {
        const vx = 1.34 * (x - p.x) - 2.4 * dx + 0.15 * Math.sin(0.85 * time + z)
        const vz = 1.34 * (z - p.z) - 2.4 * dz + 0.13 * Math.cos(0.74 * time + x)
        const ux = p.x - walker.x,
          uz = p.z - walker.z,
          d = Math.hypot(ux, uz)
        const push = (17 * Math.max(0, radius + 0.43 - d)) / Math.max(d, 0.01)
        const drag = Math.exp(-1.28 * dt)
        item.vx = (item.vx + dt * (vx + push * ux)) * drag
        item.vz = (item.vz + dt * (vz + push * uz)) * drag
        const edge = poolWidth * 0.5 - radius - 0.07,
          end = poolLength * 0.5 - radius - 0.07
        const inner = 0.14 + radius
        p.x = clamp(p.x + dt * item.vx, x < 0 ? -edge : inner, x < 0 ? -inner : edge)
        p.z = clamp(p.z + dt * item.vz, -end, end)
        if (push > 0) pool.wake(p.x, p.z, item.vx, item.vz, radius, dt, 0.55)
        item.turn += dt * (item.vx * 0.67 + item.vz * 0.31)
      }
      const lift = ball ? 0.134 : radius > 0.8 ? 0.031 : 0.039
      p.y = at(p.x, p.z) + lift
      // Cap the response at breaking waves and on the lifted water wall.
      const tiltX = clamp(-dz, -0.38, 0.38),
        tiltZ = clamp(dx, -0.38, 0.38)
      const roll = ball ? 1.31 * Math.sin(yaw + item.turn) + 0.29 * time : 0
      actor.rotation.set(
        tiltX + roll,
        yaw + item.turn + 0.11 * Math.sin(time * 0.67 + x),
        tiltZ + (ball ? yaw : 0),
        'ZXY',
      )
    }
  }
  function reset() {
    for (const item of items) {
      item.actor.position.set(item.x, pool.level, item.z)
      item.vx = item.vz = item.turn = 0
    }
    update(0, 0)
  }
  function dispose() {
    for (const item of items) r.actors.despawn(item.actor)
  }
  return { reset, update, dispose }
}
