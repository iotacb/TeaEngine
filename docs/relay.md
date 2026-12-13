# Relay · build and test a different game in the starter

**Goal** — Light three chimes in order, then carry the signal back to the entrance. The player moves with WASD or a touch stick, uses **E** or the on-screen button to ring a chime, and can restart. Running past an object never activates it. Walking through the marker in the wrong order earns no progress.

This exercise uses the baked Sun Court room unchanged. You can learn the game loop, modify it, and verify a release before installing a C++ compiler. It works with the TeaEngine 0.1.0 starter. The [game development playbook](gameplay.md) explains how to replace the room afterward.

## 1. Prepare a working copy

Extract `TeaEngine-starter.zip` into a new folder. From that folder run `npm ci` and `npm run build`. Preserve your original project if you've started customizing it. Keep the starter's `index.html`, `sun-court-look.json`, `lab.ts`, `level.ts`, Vite configuration and `public/`. Add the next two files and replace only the copy's `main.ts`.

| Authored information | Runtime meaning |
| --- | --- |
| Three `Chime` zones centered at X = −3, 0, 3 | Sort west to east by X. The center chime sits at the north end, along negative Z. |
| The `chime` model at local origin | Spawn three independent groups and share their geometry. |
| A low solid pedestal below each chime | Stop the player at the pedestal and test visibility to the elevated target. |
| Empty `lights` list | Slots 0–2 belong to the three signals. Reserve other slots if adding authored point lights. |
| Entrance at [0, 0, 5.7] | Initial feet position and return objective. |

## 2. Add `relay.ts`

Use stable events at the boundary between the scene and the rules. Rendering, input and sound can change without rewriting these tests. The state is a count of accepted events. The fourth event is returning home.

```ts
export const route = ['West', 'North', 'East', 'Entrance'] as const
export type Target = (typeof route)[number]

export function advance(progress: number, event: Target): number {
  return route[progress] === event ? progress + 1 : progress
}
```

## 3. Add `relay.test.ts`

```ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { advance, route } from './relay'

test('the route rejects shortcuts, repeated actions and extra finishes', () => {
  assert.equal(advance(0, 'East'), 0)
  assert.equal(advance(0, 'Entrance'), 0)
  assert.equal(advance(1, 'West'), 1)
  assert.equal(advance(2, 'Entrance'), 2)
  const won = route.reduce<number>(advance, 0)
  assert.equal(won, 4)
  assert.equal(advance(won, 'Entrance'), won)
})
```

Run `npx tsx --test relay.test.ts`. This test needs no DOM, graphics driver or baked files. A separate playtest still needs to check whether the player can physically reach the targets.

## 4. Replace `main.ts`

This is the whole browser entry. It reuses the starter's stick and existing restart button. The player can restart at any time. The button for ringing a chime appears only within reach. Both keyboard and touch set a single pending request. Resolve it after movement so the action uses the current pose.

```ts
import { TeaRuntime, CollisionMap, Walker, ExplorerInput } from '@tea-engine/core'
import type { V3 } from '@tea-engine/core'
import preset from './sun-court-look.json'
import { advance, route } from './relay'

const canvas = document.querySelector('canvas')!
const status = document.querySelector('output')!
const restart = document.querySelector('header button') as HTMLButtonElement
const use = document.createElement('button')
use.hidden = true
document.querySelector('header')!.append(use)
document.title = 'Relay'
document.querySelector('h1')!.textContent = 'Relay'
document.querySelector('.keys')!.textContent = 'WASD to walk · Drag to look · E to ring · R to restart'
document.querySelector('.touch')!.textContent = 'Walk on the left · Look on the right · Tap Ring nearby'
restart.textContent = 'Restart'
restart.hidden = false

const app = await TeaRuntime.create(canvas, { world: 'sun-court', quality: 'auto' })
const r = app.renderer
Object.assign(r.look, preset)
const world = r.content.world
const map = new CollisionMap(world.colliders)
const start = { x: 0, y: 0, z: 5.7, yaw: 0, pitch: -0.027 }
const player = new Walker(map, start)
const input = new ExplorerInput(canvas, document.querySelector<HTMLElement>('#stick')!)
input.captureTab = false
const stations = world.regions
  .filter(zone => zone.name === 'Chime')
  .map(({ bounds: b }) => ({ x: (b[0] + b[3]) / 2, z: (b[2] + b[5]) / 2 }))
  .sort((a, b) => a.x - b.x)
if (stations.length !== 3) throw Error('Relay requires three Chime regions')
const bells = stations.map(({ x, z }, i) => {
  const mesh = r.actors.spawn('chime')
  mesh.position.set(x, 1.65, z)
  return { x, z, mesh, name: route[i], target: [x, 1.65, z] as V3 }
})

let progress = 0
let requested = false
let message = ''
let remaining = 0
const eye: V3 = [0, 0, 0]

function reset() {
  progress = remaining = 0
  requested = false
  input.reset()
  player.place(start)
  bells.forEach(({ mesh }, i) => {
    mesh.rotation.set(0, 0, 0)
    r.setLight(i, null)
  })
  r.flash = 0
  r.water.clear()
  r.resetHistory()
}

input.bind(use, 'KeyE')
input.bind(restart, 'KeyR')
input.onAction = code => {
  if (code === 'KeyR') reset()
  if (code === 'KeyE') requested = true
}
input.onRelease = () => { requested = false }
player.onStep = p => { r.water.disturb([p.x, p.y, p.z]) }
app.before = (time, dt) => {
  const cmd = input.sample(dt)
  player.look(cmd.dx, cmd.dy)
  player.update(dt, cmd)
  player.camera(r.camera, time)
  r.camera.position.toArray(eye)
  remaining = Math.max(0, remaining - dt)

  const nearby = bells.find(bell =>
    Math.hypot(player.x - bell.x, player.z - bell.z) < 1.6 &&
    Math.abs(player.y) < 0.5 && map.clear(eye, bell.target, 0)
  )
  if (requested && nearby && progress < bells.length) {
    const next = advance(progress, nearby.name)
    if (next !== progress) {
      r.setLight(progress, { position: nearby.target, color: [3, 1.4, 0.35], range: 3 })
      progress = next
      remaining = 0
    } else {
      message = 'Ring ' + route[progress] + ' next'
      remaining = 1.2
    }
  }
  requested = false
  const atHome = Math.hypot(player.x - start.x, player.y - start.y, player.z - start.z) < 1.1
  if (atHome) progress = advance(progress, 'Entrance')

  bells.forEach(({ mesh }, i) => {
    mesh.rotation.y += dt * (i < progress ? 2 : 0.35)
    mesh.position.y = i < progress ? 2.2 : 1.65
  })
  const prompt = progress === route.length ? 'Signal delivered'
    : progress === bells.length ? 'Return to the entrance'
    : remaining ? message : 'Next chime · ' + route[progress]
  if (status.textContent !== prompt) status.textContent = prompt
  use.hidden = !nearby || progress >= bells.length
  if (nearby && !use.hidden) {
    const label = 'Ring ' + nearby.name
    if (use.textContent !== label) use.textContent = label
  }
  r.flash = progress === route.length ? 1 : 0
}
if (new URLSearchParams(location.search).has('inspect')) {
  Object.assign(window, { player, runtime: app })
}
input.resume(false)
reset()
app.start()
```

## 5. Play the production build

Run `npm run build` and `npm run preview`. Open the printed URL. The optional query `?inspect` exposes `window.player` and `window.runtime` in this example. The release page without the query exposes neither. In a game with unrestricted public builds, remove the debug branch if it is unnecessary.

Walk straight from the entrance to the middle row at Z ≈ −0.6. A good test path is below. Positions indicate feet, all near Y = 0. Stand beside the pedestals. Their centers have collision.

| Step | Position (X, Z) | Action and expected result |
| --- | --- | --- |
| 1 | (2, −0.6) | Use East first. The hint says to ring West. Nothing lights up. |
| 2 | (−2, −0.6) | Press E or tap Ring West. The western bell rises and the goal changes to North. Repeat to check that the count stays put. |
| 3 | (0, −4.6) | Ring North. Walk back along the center aisle to avoid the pedestal. |
| 4 | (2, −0.6) | Ring East. All bells are raised. The instruction asks you to return. |
| 5 | (0, 5.7) | The signal is delivered. The camera light turns on. |
| 6 | Anywhere | Press R or tap Restart. Return to the entrance with the lights off and West as the first target. |

The separate lab still shows its own preview animations. It never runs `main.ts`. Changing the room or templates later needs a matching change to `lab.ts`.

## 6. Turn the example into your own design

- For multiple floors, calculate the vertical range from each zone. Relay assumes a single floor and three separated stations. If ranges overlap, choose the closest visible station or select along the view ray.
- For a different route, encode unique station names in `level.ts` and map those IDs explicitly. Sorting by X is specific to this room. Keep IDs stable across saves.
- To add a timer, accumulate `dt` only while playing. Decide what happens on timeout, add that event to the rules, and clear the timer on reset. Simulate a long frame and a hidden tab.
- To tie a weather change to the mission, request it once when progress changes. Decide whether restart should clear wetness instantly. Avoid starting a new transition on every frame.
- For a single-page application with level switching, move startup into a mount function and return a teardown function. Dispose the input and runtime before replacing the canvas. Relay itself is a single-page, single-level game with no persistent state or audio requirement.
