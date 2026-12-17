# Interactive water

Start with a walkable puddle in Sun Court. Then use the recipe that fits your level. The renderer runs the water simulation. Your game decides how to move swimmers, boats and floating props.

## Try the seven scenes

In the [TeaEngine checkout](https://github.com/iotacb/TeaEngine), run `npm ci` and `npm run dev`. Open the following paths at the address Vite prints. Tidewater includes the terrain and lighting. You can try it without a bake.

| Scene | What to try | What to use in your game |
| --- | --- | --- |
| [Puddles](#add-a-puddle-to-sun-court) · `/water.html#puddles` | Walk across the edge or tap a wet spot. | A shallow surface with a `contains` mask |
| [Pool](#build-a-pool-or-lake) · `/water.html#pool` | Watch a splash reflect off the walls. | A fixed grid over a visible bed |
| [Ocean](#make-a-boat-displace-water) · `/water.html#ocean` | Steer into a swell and watch the bow. | A moving grid with `ocean: true` and `follow` |
| [Sea](#make-a-boat-displace-water) · `/water.html#sea` | Turn in calmer water to see the stern trail. | Smaller `swell`, separate bow and stern contacts |
| [Shore](#break-waves-on-a-beach) · `/water.html#shore` | Wait for a wave to retreat and leave foam on the sand. | An ocean with a shared `seabed` profile |
| [Waterfall](#route-a-waterfall-over-rocks) · `/water.html#waterfall` | Switch **Flow** off, let the stream drain, then restart it. | A 3D stream feeding a lake, with `waterTerrain` for rock collisions |
| [Drift](#lift-water-and-swim-through-it) · `/water.html#drift` | Enter a suspended drop, release it and dive through the bubbles. | Deformable volumes, underwater views, reflected caustics and [cloth](cloth.md) |

At `/water.html?floats&materials#drift`, use **WASD** to move and drag to look. Approach the orca in the window lane or the crocodile in the near lane. Swim into the side of the nose or tail to turn it. Press **F** to dive under it and **F** again to surface. The balls, rings and loungers bob alongside them. **T** or the ring button toggles all 16 toys and **R** restores their starting positions. This layout starts with the suspended water released.

Press **M** and select **Clear vinyl** to change the rose-tinted ring near the starting deck. The **Glass** controls adjust its tint, transmission and frost independently of the windows. Select **Vinyl** for the opaque toys and their printed markings.

Use `/water.html?materials#pool` to compare a wet deck with the outdoor waterfall. Add `webgpu` or `webgl` to the query before the hash to choose the renderer. The [surface guide](finishes.md#physical-finishes) explains wetness and glass.

Use the camera button or **P** to download the current view without controls. It saves a [linear OpenEXR](engine.md#export-a-linear-hdr-photograph) when floating-point readback is available, or a graded JPEG in compatibility mode. The game continues after capture. The button's tooltip shows which format is active.

For a reflective floor that only needs footstep rings, use a wet material in the level. Set `wet` between 0 and 1, match the horizontal patch to a mirror height and choose `FX.water` for a continuous film or `FX.floor` for patchy wetness. Use a simulated surface when you need moving geometry, height queries, wakes or foam.

## Add a puddle to Sun Court

1. Use a starter ZIP that includes this guide. To build one from the checkout, run `npm run starter` after `npm ci` with a C++17 compiler available. Extract `release/TeaEngine-starter.zip` into an empty folder.
2. Run `npm ci` and `npm run dev` in the extracted folder. Open the local address. The starter already has a floor at Y = 0, a mirror, walking controls and footstep events.
3. In `main.ts`, insert this block immediately before `runtime.start()`. The starter already defines `r` as `runtime.renderer`. Save the file, look down and walk forward with **W**.

```ts
const puddle = r.water.add({
  center: [0, 0.024, 2.4],
  size: [4, 3],
  depth: 0.024,
  resolution: 96,
  clarity: 0.35,
  contains: (x, z) => (x / 1.85) ** 2 + ((z - 2.4) / 1.3) ** 2 < 1,
})
puddle.disturb(0, 2.4, 1.8, 0.32, 0.33)
```

The initial splash marks the center. The simulation covers four metres along X and three along Z. The ellipse cuts out the corners. The center's Y coordinate sets the resting waterline, 24 mm above the floor. All positions are in world metres, with Y up. Register each surface once after loading the world. You can change these settings without rebaking.

`puddle.disturb(x, z, strength, radius, foam)` applies one impact. It returns `false` if the point is dry or outside the interactive grid. The starter's `player.onStep` already calls `r.water.disturb([p.x, p.y, p.z])` at the feet. This picks the first matching surface, falls back to wet materials and returns wetness from 0 to 1 for footstep audio.

### Leave a trail while wading

In the existing `runtime.before` callback, replace just `player.update(dt, command)` with this block. It uses actual movement after collision so pushing against a wall makes no wake.

```ts
const oldX = player.x
const oldZ = player.z
player.update(dt, command)
const y = puddle.heightAt(player.x, player.z)
if (dt > 0 && y !== undefined && player.y < y && player.y >= puddle.level - puddle.depth) {
  const vx = (player.x - oldX) / dt
  const vz = (player.z - oldZ) / dt
  puddle.wake(player.x, player.z, vx, vz, 0.31, dt)
}
```

Walk through the ellipse and press **R**. The starter calls `r.water.clear()` on restart, so the water settles and the next step can disturb it again. In an outdoor level, `await r.setWeather('rain', 1)` adds drops to exposed water automatically.

## Build a pool or lake

The remaining recipes are independent setups for your own levels. Each uses `const r = runtime.renderer`. Choose one for a given waterline. Keep a single update callback and pass elapsed seconds as `dt`.

Author the bottom, walls and walking colliders in the level. Leave the space at the waterline open. For this pool, set the floor at Y = −0.6 inside an 8 × 12 m opening centered on the origin. Put `mirrors: [0]` in the world settings for planar reflections at Y = 0. Rebuild the static scene after geometry or mirror edits with `npm run relight` in the starter.

```ts
const pool = r.water.add({
  center: [0, 0, 0],
  size: [8, 12],
  depth: 0.6,
  resolution: 128,
  clarity: 2,
  swell: 0.015,
})
pool.disturb(1, 2, 1.5, 0.4, 0.3)
```

`depth` controls the vertical range of foot contacts and limits local displacement. The visible bottom comes from your mesh. Increase `clarity` to see farther through the water. For a lake, add a `contains(x, z)` function that returns `false` on banks, islands and solid obstacles. The engine samples it once during creation. Make each barrier wide enough to occupy grid cells.

For floating props, use `pool.heightAt(x, z)` for world Y and handle `undefined` on dry ground. Sample multiple points under a large object for tilt. Your game supplies buoyancy, swimming rules and collision.

Set `capillary` from 0 to 4 in `r.water.add(...)` for small wind ripples. The default 0 preserves the original surface. Try 1.2 in a sunlit pool. Subpixel slopes widen the sun glint as the camera moves away. The visual ripples leave `heightAt`, wakes and collision unchanged.

## Lift water and swim through it

Open `/water.html#drift` or press **7**. **G** lifts or releases the water. Click the suspended body to push it or drag it down and hold it just above the pool to watch the neck form. **V** takes you inside it and back to the deck. **F** dives or surfaces. Click underwater to release air. **C** moves to the curtains, where you can walk through, drag a fold or throw a ball with **E**. **N** changes the lighting. **R** resets the scene and **H** hides the controls. On touchscreens use the labeled buttons, the left thumb to move and the right to look or grab. With reduced motion enabled the pool starts level.

Here is a separate 8 × 12 m basin for a room with a two-metre-deep pool, a mirror at Y = 0 and a ceiling six metres high. Choose the water tint in linear RGB. Match the basin depth to the actual floor. A room reflection volume covering the pool and ceiling helps fill in rays that leave the screen.

```ts
const deck = r.water.wetFloor({
  bounds: [-6, -8, 6, 8], level: 0.16, cells: [120, 160],
  elevation: (x, z) => Math.abs(x) < 4 && Math.abs(z) < 6 ? null : 0,
  drain: (x, z) => Math.abs(x) > 4.3 && Math.abs(x) < 4.5 ? 2 : 0,
})
const basin = r.water.add({
  center: [0, 0, 0], size: [8, 12], depth: 2, resolution: 144,
  color: [0.009, 0.12, 0.19], clarity: 8, swell: 0.035,
  refraction: 1, caustics: 1, projectedCaustics: 0.75, causticReach: 9, bubbles: 1.3, spillTo: deck,
})
basin.aerate([1, -1.7, 2], 64, 0.25)
const drop = basin.lift(0, 0, { radius: 1.1, submergence: 0.88, cohesion: 0.36, target: [0, 2, 0] })
function moveAnchor(x: number) {
  drop?.hold([x, 2, 0])
}
function restoreGravity() {
  drop?.release()
}
function checkEye() {
  return r.water.mediumAt(r.camera.position.toArray()) === basin
}
```

Call `moveAnchor` from your input or animation update. Use `drop?.impulse([0.6, 0.2, 0])` to kick the body and `restoreGravity()` to let it fall. Use `release(0)` to coast instead. Inspect `basin.volumes` before reusing a handle after a return or reset.

`submergence` starts the centre below the local surface in metres. Start about 0.8 radii down for a smooth lift. `cohesion` controls how far the pool reaches towards a slowly moving drop. It defaults to 0.36 radii. Raise it for a longer neck or set it to 0 for a sharp intersection. At speed the connection narrows and sheds spray.

Try lifting the same radius to different heights. A faster return throws out a thin crown on contact. The remaining water drives a trough into the pool and pushes a wider wave ahead of it. A fast rebound sends a second jet up from the centre. Drops fall back under gravity, leaving smaller ripples and foam. Moving a held body through the water also produces spray.

`spillTo` is optional. Give it the [wet floor](finishes.md#water-films) covering the surrounding deck. Match the top of the coping with the first floor cells outside the rectangular basin and seal the pool interior with `null`. Waves that clear the lip wash over the tiles. Airborne drops can land farther out. The shallow film drains and evaporates independently. It represents the wet surface left by splashes. The basin keeps its bulk volume and does not drain into the room. Use `basin.clear()` to reset the wave grid, `deck.clear()` to dry the floor, or `r.water.clear()` for both.

The wave grid supplies water near the lift and takes it back at the landing site. The resulting trough and crest travel out at the configured wave speed. Sample `basin.heightAt(x,z)` to float a prop on these waves. `basin.level` is the basin-wide mean used for volume accounting. It falls below `basin.restLevel` by the volume of the emerged cap divided by the wet area. A neck can fold back over itself, so use `basin.submerged(point)` for a point inside the connection.

Use `checkEye()` for game logic such as muffling sound. The renderer automatically changes absorption and the view through the underside as the camera crosses a wave or enters a free volume. Keep the camera above the physical bed. The surface can refract geometry visible to the camera. It uses nearby room captures and the sky when it needs another view. Objects hidden behind other geometry can still disappear at the screen boundary.

Increase `clarity` for a clear pool, reduce it for muddy water. Start with `caustics: 1` and check both the sunlit tiles and the shadows. In rectangular basins, light falls on the floor, walls and submerged props before the surface refracts the view. Swell and splash rings bend the pattern. It picks up the colour of the material and the available light, so it fades as the room darkens. Set `caustics: 0` to turn it off.

Set `projectedCaustics` between 0 and 1 to blend in light projected from the live simulation. The default 0 keeps the analytic pattern. On WebGPU, the renderer traces sunlight through the height grid, swell and short ripples to the authored basin depth. It accumulates the light where rays cross, filters it over a small area and tests sun visibility at the water surface. The same field lights the tiles in a photograph, underwater and from the deck. A still exposure can reuse the field until the sun or waves change.

Use this for flat-bottomed pools. The first two visible eligible rectangular basins within the lighting slots get a projection. Resolution depends on quality, basin size and depth, up to 768 texels per axis. The effect fades near the rim, vertical walls, objects above the bed, at very oblique viewing angles and in shade. Compact, WebGL 2, masked basins and oceans retain their existing lighting. On WebGPU, hybrid worlds also filter compressed reflections along the direction of the ripples when `capillary` is positive.

Set `causticReach` above the highest receiving surface to allow the light to fade near the limit. The upward projection uses a soft rectangular footprint, so leave it off for irregular ponds close to another room. The renderer reserves up to four of its eight basin slots for these projections. Oceans, pools with a `contains` mask and pools beyond the slot limit use the light and depth of the visible underwater scene.

Impacts and active waterfalls inject bubbles automatically. For a vent, call `aerate` periodically using simulation time. It returns the number accepted.

The [Drift game loop](https://github.com/iotacb/TeaEngine/blob/main/examples/water/drift.ts) keeps swimmers, lane floats, controls and ball motion in the example. The liquid and fabric systems can be used independently.

## Make a boat displace water

For a sea, start with `swell: 0.17`. Try `0.68` for the ocean. The waves extend to the far plane, while `size` sets the area that responds to contacts. This example assumes a boat pointing along negative Z with its origin near the waterline.

```ts
const sea = r.water.add({
  ocean: true,
  center: [0, 0, 0],
  size: [44, 44],
  depth: 9,
  resolution: 188,
  swell: 0.17,
  direction: 1.12,
  damping: 0.73,
})

function moveWater(x: number, y: number, z: number, vx: number, vz: number, dt: number) {
  sea.follow(x, z)
  for (const side of [-1, 1]) {
    const point: [number, number, number] = [x + side * 0.4, y - 0.35, z - 2.1]
    sea.push(point, [vx, vz], [side * 0.6, -0.8], 0.65, dt)
  }
  sea.wake(x, z + 2.7, vx, vz, 1.1, dt, 0.43)
}
```

Call `moveWater` from `runtime.before` after moving the boat. For example, a boat travelling straight ahead at 4 m/s passes `moveWater(x, y, z, 0, -4, dt)`. Keep the order of operations.

1. `follow` centers the interaction grid on the boat and preserves overlapping wakes. Use it only on an ocean.
2. `push` takes a submerged hull point, its horizontal velocity in m/s, an outward XZ normal, a contact radius in metres and `dt`. Only a face moving into the water pushes a crest ahead of it. A bow lifted clear makes no splash.
3. `wake` adds the separate trail behind the stern. Adjust the width and final strength for the propeller.

For steering, rotate the contact offsets and normals with the boat. Include the velocity of each point as the hull turns. The [Tidewater game loop](https://github.com/iotacb/TeaEngine/blob/main/examples/water/main.ts) samples the bow, stern, port and starboard heights for pitch and roll.

## Break waves on a beach

Share a single height function between level generation and the browser. Use it for the sand vertices, walking colliders and `seabed`. It returns world Y at each XZ position. Here the bed rises through Y = 0 near Z = 0 and waves travel towards positive Z.

```ts
function beach(x: number, z: number) {
  return 0.105 * (z + 1.5 * Math.sin(x * 0.16))
}

const surf = r.water.add({
  ocean: true,
  center: [0, 0, 0],
  size: [56, 38],
  depth: 1.4,
  resolution: 224,
  swell: 0.38,
  direction: Math.PI / 2,
  seabed: beach,
})
```

Angles run from +X towards +Z in radians. Keep the breaking zone inside the grid. An ocean uses `seabed` for wet and dry areas. A fixed `contains` mask is only valid on a basin. A retreating wave leaves foam on the sand for about two seconds and a wet sheen for about five. The exposed sand is already dry for gameplay queries, so `surf.heightAt(x, z)` returns `undefined` there. See the [shared beach profile](https://github.com/iotacb/TeaEngine/blob/main/examples/water/beach.ts).

## Route a waterfall over rocks

Build the streambed as solid terrain sloping into a lake. Sample it once after loading. The following coordinates match the [Tidewater mountain](https://github.com/iotacb/TeaEngine/blob/main/examples/water/stream.ts). For your own level, move the lake, sampling region, outlet and simulation bounds together.

```ts
import { waterTerrain } from '@tea-engine/core'

const bed = waterTerrain(r.content, [-64, 0, -9, -44, 16, 24], 0.045)
const level = 1.077
const lake = r.water.add({
  center: [-54, level, 0],
  size: [19, 17],
  depth: 0.84,
  resolution: 160,
  swell: 0.053,
  contains: (x, z) => bed(x, z) < level && Math.hypot((x + 54) / 8.6, z / 7.55) < 1,
  waterfalls: [{
    lip: [-52.35, 12.427, 19.7],
    width: 3.65,
    velocity: [-0.34, -3.1],
    flow: 9.8,
    spacing: 0.196,
    bounds: [-61, 0.32, 0, -47, 15.4, 21.3],
    bed,
  }],
})
lake.prime(6.5)

function setSpring(on: boolean) {
  lake.falls[0].flow = on ? 9.8 : 0
}
```

- **Terrain.** `waterTerrain` takes the loaded content, `[minX, minY, minZ, maxX, maxY, maxZ]` and sample spacing in metres. It keeps the highest static solid at each point. Keep overhead structures out of the sampling region. A single height cannot represent a tunnel. Pass the same `bed` to the stream and lake mask.
- **Outlet.** `lip` is the bottom center of the source above the lake. Set its width in metres, initial XZ velocity in m/s and supply in m³/s. Water parcels fall under gravity, collide with the bed and transfer impacts to the lake. For a short free fall into a pool, omit `bed` and `bounds` to use the default flight region.
- **Volume.** `bounds` uses the same corner order. Include the entire course, space above the outlet and a lower Y below the lake level. Increase `spacing` for fewer, larger parcels. If `lake.falls[0].escaped` grows rapidly, inspect the bounds, trapped pockets and landing area.
- **Controls.** `prime` simulates a few seconds synchronously before the first frame. Use it once at load or after a reset. Call `setSpring(false)` to stop the supply and let the existing stream drain. Call `setSpring(true)` to restart it.

## Tuning and cleanup

| Symptom | Check |
| --- | --- |
| Water meets the bank in a hard line | Compare the rendered sand elevation with `seabed` at the same world coordinates. Use enough sand vertices to follow bends in the profile. |
| A splash is missing | Check `surface.heightAt(x, z)`, the foot Y and the grid bounds. Move an ocean grid before applying contacts. |
| Ripples are expensive or the solver rejects the setup | Lower `resolution` or wave `speed`. Resolution counts cells along the longer axis. Try 96 for a puddle and 128 for a pool. Increase `damping` to settle waves sooner. |
| An old body still reacts after a scene switch | Call `r.water.remove(surface)` for each departing body. `surface.clear()` resets one simulation and `r.water.clear()` resets all. Both keep registered surfaces, swell and source rates. |

See **Interactive water** in the engine reference for the complete option table, units and limits. It lives in `docs/engine.md` in the checkout and starter, and `README.md` in the installed SDK. The [game development playbook](gameplay.md) covers the level build and launch workflow.
