// Edit this file, then run npm run relight. It runs in Node, outside the browser.
import { World, FX, Y, Z, tint } from '@tea-engine/core/author'
import { Materials, pack } from '@tea-engine/core/compiler'

const assets = new Materials()
await assets.weather()
const stone = await assets.add('stone', 0xd8b18b, { properties: { density: 12, fx: FX.wall } })
const brick = tint(stone, 0xd66b44)
const brass = await assets.add('gold', 0xf3bd59, { properties: { rough: 0.26, metal: 0.79 } })
const floor = await assets.add('floor', 0x375661, { properties: { fx: FX.water, wet: 0.9, density: 10 } })
const pearl = await assets.add('pearl', 0xffe6a1, { properties: { fx: FX.glow } })
const world = new World({
  directional: true,
  hybrid: true,
  sun: { direction: [-0.71, 0.95, -0.35], energy: [6.5, 4.6, 2.4], sky: [0.67, 1, 1.52] },
  shadow: { target: [0, 1, 0], width: 25, height: 24 },
  grid: { origin: [-6, 0, -8], spacing: 0.65, size: [20, 12, 26] },
  mirrors: [0],
  lights: [],
  fog: [0.055, 0.083, 0.15],
  skyColor: [0.21, 0.61, 1.19],
  reflections: [{ position: [0.17, 2, 1.15], bounds: [-6, -1, -8, 6, 6, 8] }],
})

world.floor(floor, [0, 0, 0], 12, 16)
world.collider([0, -0.1, 0], [12, 0.2, 16])
for (const side of [-1, 1]) {
  world.box(brick, [side * 6.2, 2, 0], [0.4, 4, 16], true)
  world.box(stone, [0, 2, side * 8.2], [12.8, 4, 0.4], true)
  for (let z = -6; z <= 6; z += 3) {
    world.box(stone, [side * 4.8, 2, z], [0.52, 4, 0.52], true)
    world.box(brass, [side * 4.8, 0.26, z], [0.53, 0.145, 0.53])
    world.box(stone, [side * 4.8, 4.1, z], [0.84, 0.25, 0.84])
  }
  world.box(stone, [side * 4.8, 4.4, 0], [0.77, 0.35, 16])
}
for (let z = -6; z <= 6; z += 3) world.box(stone, [0, 4.78, z], [10, 0.45, 0.51])
for (const [x, z] of [
  [-3, -0.6],
  [0, -5.7],
  [3, -0.6],
]) {
  world.rod(stone, [x, 0.01, z], [x, 0.54, z], 0.58, 32, 0.34)
  world.ring(brass, [x, 0.54, z], Y, 0.36, 0.04, 32)
  world.collider([x, 0.69, z], [1.04, 1.38, 1.04])
  world.zone('Chime', [x - 1.6, 0, z - 1.6, x + 1.6, 3, z + 1.6])
}

world.model('chime', () => {
  world.ring(brass, [0, 0, 0], Z, 0.565, 0.045, 48, 8)
  world.ring(brass, [0, 0, 0], Y, 0.462, 0.022, 40, 6)
  world.ellipsoid(pearl, [0, 0, 0], [0.127, 0.258, 0.127], 16, 10)
  world.rod(brass, [0, -0.56, 0], [0, 0.56, 0], 0.014)
})
await pack(world, 'sun-court', assets.library)
