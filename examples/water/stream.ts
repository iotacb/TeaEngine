import type { V3, WaterField } from '@tea-engine/core'

// Local +Z runs downstream, towards the viewer. The valley faces the sun.
export const origin: V3 = [-54, 1.077, 0]
export function point(x: number, y: number, z: number): V3 {
  return [origin[0] - x, origin[1] + y, origin[2] - z]
}

// Cross sections for the mountain channel from the spring to the lake.
export const course = [
  { x: -1.65, y: 11.35, z: -19.6, width: 3.65 },
  { x: -1.34, y: 11.02, z: -18.35, width: 4.1 },
  { x: -1.03, y: 7.15, z: -16.94, width: 4.65 },
  { x: 0.36, y: 6.58, z: -14.22, width: 5.4 },
  { x: 0.8, y: 4.64, z: -12.94, width: 5.8 },
  { x: 0.48, y: 4.08, z: -10.14, width: 7.6 },
  { x: 0.15, y: 0.95, z: -8.98, width: 8.25 },
  { x: 0.1, y: 0.4, z: -7.46, width: 8.65 },
  { x: 0, y: -0.3, z: -6.43, width: 9.25 },
]
export const discharge = 9.8

export function shore(x: number, z: number) {
  return (
    Math.hypot(x / 8.6, (z - 0.1) / 7.55) + 0.042 * Math.sin(x + z * 0.4) + 0.038 * Math.sin(1.63 * z - x * 0.5)
  )
}

export function fillStream(water: WaterField, mobile: boolean, bed: (x: number, z: number) => number) {
  const spring = course[0]
  return water.add({
    center: origin,
    size: [19, 17],
    depth: 0.84,
    resolution: mobile ? 132 : 200,
    color: [0.018, 0.122, 0.096],
    clarity: 1.24,
    swell: 0.053,
    damping: 0.94,
    waterfalls: [
      {
        lip: point(spring.x, spring.y, spring.z - 0.1),
        width: spring.width,
        velocity: [-0.34, -3.1],
        flow: discharge,
        spacing: mobile ? 0.24 : 0.196,
        bounds: [-61, 0.32, 0, -47, 15.4, 21.3],
        bed,
      },
    ],
    contains: (x, z) => shore(origin[0] - x, origin[2] - z) < 1.035 && bed(x, z) < origin[1] + 0.02,
  })
}
