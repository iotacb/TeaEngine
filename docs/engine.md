# TeaEngine · building a game

TeaEngine is a code-first WebGPU and WebGL 2 engine for dense, mostly static environments with moving props. It combines lighting computed on a development machine with a custom renderer, a first-person controller and browser audio. The starter contains a complete level and game. Edit `level.ts` to change the space and `main.ts` to change what the player can do.

Read the [game development playbook](gameplay.md) for the full path from the starter to a release. [Relay](relay.md) turns Sun Court into a new game with a testable objective. This guide is the technical reference and includes a separate from-scratch scene.

[Surfaces and light](finishes.md) covers the 0.3 renderer, the Foundry example, new authoring functions and migration. Existing version 3 scene meshes continue to load.

## Install

Use Node 22.12 or newer and an ESM project. A game built from the starter only needs `npm ci` and `npm run dev`. It includes a lockfile, a vendored copy of TeaEngine and a compiled level. In an existing Vite project install the local package with `npm install ./tea-engine-core-0.3.0.tgz` and install `tsx` for offline TypeScript scripts.

| Import | Runs in | Purpose |
| --- | --- | --- |
| `@tea-engine/core` | Browser | Runtime, renderer, actors, input, physics, audio, local photographs |
| `@tea-engine/core/inspector` | Browser | Optional full-page lighting inspector, comparison slider and look editor |
| `@tea-engine/core/author` | Node | World builder, material descriptions, constants, vector math |
| `@tea-engine/core/compiler` | Node | Texture generation, validation, mesh packing and bake input |
| `tea-bake` | npm script or `npx` | Compile and run the offline C++17 light transport solver |

Separate Node and browser entry points keep Sharp, the mesh encoder and native tools out of the web bundle. Both renderers use Three.js for scene objects, transforms and cameras. TeaEngine manages native WebGPU resources and command submission. The WebGL 2 path uses the Three.js renderer. The SDK ships compiled WGSL. A game needs no shader compiler or special Vite plugin. Meshoptimizer supplies the mesh codec and offline simplification.

## 1. Author a level

Save this minimal room as `room.ts` in the project root. Use a fresh name for each different texture in a project. Multiple levels share `public/textures`.

```ts
import { World, FX, Y } from '@tea-engine/core/author'
import { Materials, pack } from '@tea-engine/core/compiler'

const assets = new Materials()
await assets.weather()
const stucco = await assets.add('stucco', 0xe9d2a4, {
  properties: { density: 12, fx: FX.wall }
})
const slate = await assets.add('slate', 0x597581, {
  properties: {
    density: 12, wet: 0.85, fx: FX.floor,
    finish: { name: 'Slate', wetness: 0.12, puddles: 0.35, wetRoughness: 0.1 }
  }
})
const gold = await assets.add('gilt', 0xf7c267, {
  properties: { rough: 0.27, metal: 0.84, finish: { name: 'Gold', anisotropy: 0.38 } }
})

const level = new World({
  sun: { direction: [-0.8, 1, -0.5], energy: [7, 5, 3], sky: [0.6, 0.9, 1.4] },
  shadow: { target: [0, 1, 0], width: 21, height: 20 },
  grid: { origin: [-6, 0, -6], spacing: 0.6, size: [21, 12, 21] },
  mirrors: [0],
  contactRadius: 0.3,
  reflections: [{ position: [1, 2, 0], bounds: [-6, -1, -6, 6, 5, 6] }],
  lights: [],
  fog: [0.055, 0.083, 0.15],
  skyColor: [0.21, 0.61, 1.19]
})

level.floor(slate, [0, 0, 0], 12, 12)
level.collider([0, -0.1, 0], [12, 0.2, 12])
for (const sign of [-1, 1]) {
  level.box(stucco, [sign * 6.2, 2, 0], [0.4, 4, 12], true)
  level.box(stucco, [0, 2, sign * 6.2], [12.8, 4, 0.4], true)
}
for (let x = -4; x <= 4; x += 2) {
  level.box(stucco, [x, 4.1, 0], [0.41, 0.3, 12])
}
level.model('halo', () => level.ring(gold, [0, 0, 0], Y, 1, 0.06, 48, 8))
await pack(level, 'atrium', assets.library)
```

Generate the world with `npx tsx room.ts`, then run `npx tea-bake atrium`. This step requires Visual Studio C++ Build Tools, clang++ or g++. On Windows the compiler script detects the Visual Studio installation with vswhere. Set `CXX` to the path of a compatible GCC-style compiler if desired.

| Output | Use |
| --- | --- |
| `.work/atrium.scene` | Native solver input. Keep on the development machine. |
| `public/atrium/world.json` | Coordinate encoding, material slots, draw ranges, collision, lighting and visibility metadata |
| `public/atrium/world.tea` | Compressed vertex streams and both index levels |
| `public/atrium/rain.tea` | Compressed static shelter heights for precipitation, wet surfaces and outdoor audio |
| `public/atrium/lighting.json` | Bake settings and geometry signature |
| `public/atrium/map.webp` and `probes.webp` | Lossless RGB irradiance and directional probes |
| `public/atrium/contacts.tea` and `contacts-sm.tea` | Short-range occlusion at two resolutions for worlds with `contactRadius` |
| `public/textures` | Device-specific WebP texture arrays, optional relief and weather noise |

Repeat the authoring script when you change the geometry, material descriptions or lighting. Re-run the baker when the static transport signature changes. A changed sun direction, sky energy, probe lattice, diffuse reflectance or traceable surface requires a new bake. A changed player speed, runtime actor transform, local point light or camera exposure does not. The loader checks the signatures before using the lighting.

The compiler applies lossless DEFLATE to the Meshoptimizer streams when this reduces size. Older unwrapped meshes still load. The browser uses its native streaming decoder when available and falls back to the bundled decoder. Serve `.tea` as binary files without manually setting a Content-Encoding header.

## 2. Run the game

Use Vite with `base: './'` and an ES2022 build target. Place this markup in `index.html`.

```html
<!doctype html>
<html lang="en">
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta charset="utf-8">
    <title>Atrium</title>
    <style>
      body { margin: 0; overflow: hidden; background: #162123 }
      canvas { display: block; width: 100vw; height: 100dvh; touch-action: none }
      #stick { position: fixed; translate: -50% -50%; border: 1px solid white; border-radius: 50%; pointer-events: none }
      #stick i { display: block; margin: 31%; width: 38%; height: 38%; background: white; border-radius: 50% }
    </style>
  </head>
  <body>
    <canvas aria-label="Walkable atrium"></canvas>
    <div id="stick" hidden><i></i></div>
    <script type="module" src="./main.ts"></script>
  </body>
</html>
```

Use this browser entry in `main.ts`. Zero yaw faces negative Z. Walker coordinates refer to the player's feet.

```ts
import { TeaRuntime, CollisionMap, Walker, ExplorerInput } from '@tea-engine/core'

const canvas = document.querySelector('canvas')!
const app = await TeaRuntime.create(canvas, {
  world: 'atrium', quality: 'auto', backend: 'auto', output: 'auto'
})
const r = app.renderer
r.hdrHeadroom = 4
r.finishes.set('Slate', { wetness: 0.24 })
const player = new Walker(new CollisionMap(r.content.world.colliders), {
  x: 0, y: 0, z: 4, pitch: 0, yaw: 0
})
const input = new ExplorerInput(canvas, document.querySelector('#stick')!)
input.captureTab = false
input.resume(false)
input.onAction = code => {
  if (code === 'KeyF') r.flash = 1 - r.flash
}
player.onStep = p => { r.water.disturb([p.x, p.y, p.z]) }
const puddle = r.water.add({
  center: [0, 0.012, 2], size: [3, 2], depth: 0.02, resolution: 64,
  contains: (x, z) => (x / 1.4) ** 2 + (z - 2) ** 2 < 0.94
})
puddle.disturb(0, 2, 2)
const halo = r.actors.spawn('halo')
halo.position.set(0, 1.6, 0)
app.before = (seconds, dt) => {
  const cmd = input.sample(dt)
  player.look(cmd.dx, cmd.dy)
  player.update(dt, cmd)
  player.camera(r.camera, seconds)
  halo.rotation.set(0.73, seconds * 0.6, seconds * 0.35, 'YXZ')
}
app.start()
```

The starter builds on this pattern by locating authored regions, checking the player’s distance to them, playing three different notes and updating lights and a score. The project includes a second scene called Meridian with a moving brass armillary and switchable lighting.

### WebGPU and HDR

Use `TeaRuntime.create` on an unused canvas. The default `backend: 'auto'` tries a hardware WebGPU adapter on localhost or HTTPS and falls back to WebGL 2 when device negotiation fails. `backend: 'webgpu'` requires WebGPU and reports a startup error if it cannot be obtained. `backend: 'webgl2'` explicitly selects the original backend. `compat: true` selects its encoded 8-bit path and is incompatible with a forced WebGPU request. The synchronous `new TeaRenderer(canvas, content, quality)` constructor still starts with WebGL 2.

| Choice | Presentation |
| --- | --- |
| `output: 'auto'` | Follow the display's dynamic range, including changes while the game is running. |
| `output: 'sdr'` | Present an ordinary SDR image on either renderer. |
| `output: 'hdr'` | Request a WebGPU canvas with `rgba16float` and extended tone mapping, even on an SDR screen. Fall back to SDR if the browser lacks this configuration. |

Read `r.backend` and `r.output` for the selected modes. An extended canvas still needs an HDR display and OS support to show highlights above white. `r.hdrHeadroom` sets the peak relative to SDR white, from 1 to 8, default 4. Exposure and bloom operate before presentation. `renderStill()` and the JPEG photo archive retain SDR output. Use `renderEXR()` for ungraded high-dynamic-range photographs.

Use `r.lost` to check availability. The runtime pauses on loss, requests a replacement WebGPU device and rebuilds resources from CPU data. Handle `app.onContext(lost)` to suspend and resume gameplay. Set `app.onError` to show a recovery screen when restoration fails. A canvas keeps its original context type. Create a fresh canvas to switch renderers after startup.

Existing version 3 levels load without recooking. For games that add their own Three.js shaders or issue raw WebGL calls, choose `backend: 'webgl2'`. The native pipeline supports the engine's built-in passes. In TypeScript, import `isWebGPU` from `@tea-engine/core` and narrow `r.gpu` before using backend-specific calls. For example, `if (isWebGPU(r.gpu)) await r.gpu.device.queue.onSubmittedWorkDone()` waits for native submission during a test. Avoid waiting on the GPU in the game loop.

## 3. Geometry and materials

The coordinate system is right-handed. Distances are in metres, angles are in radians and Y points up. A `V3` is a tuple of three numbers. Bounds use the order `[minX, minY, minZ, maxX, maxY, maxZ]`. Geometry faces use counterclockwise winding on the side that receives light.

| World method | Meaning |
| --- | --- |
| `box(mat, center, size, solid?)` | Centered cuboid. Pass true to add a static collision volume. |
| `bevelBox(mat, center, size, radius, segments?, solid?)` | Round the edges of a cuboid. Start with one segment for small props. Collision uses the outer box. |
| `lathe(mat, center, profile, sides?, caps?)` | Revolve a bottom-to-top list of `[height, radius]` pairs around local Y. The defaults are 16 sides and closed ends. |
| `disc(mat, center, axis, radius, sides?, up?)` | A circular face with planar UVs for a dial or end cap. The default is 20 sides with Y as the up hint. |
| `panel(mat, bottomLeft, right, up)` | Patch defined by two edge vectors. Can be lightmapped. |
| `floor(mat, center, width, depth)`, `front(mat, center, width, height)` | Rectangles facing +Y or +Z. Supply collision separately. |
| `face(mat, points, uv?, normals?)` | Convex polygon, triangulated as a fan. Split concave polygons first. |
| `at(position, yaw, fn, pitch?, roll?)` | Nested local frame for geometry and colliders emitted inside the callback |
| `beam`, `rod`, `tube`, `ring`, `ellipsoid` | Beams, cylinders, tapers, curved rails, rings and rounded forms |
| `grid(mat, cols, rows, point, normal?, mapping?)` | Evaluate a position and optional normal at each pair of normalized parameters. |
| `drape(mat, cols, rows, point, mapping?)` | Like a grid, with finite-difference normals for curved surfaces and cloth. |
| `collider(center, size)` | A static box in the current frame. The walker, route planner and sightline tests use its rotated horizontal footprint. Pitch and roll expand the upright footprint conservatively. |
| `zone(name, bounds)` | Named region in world coordinates. Read via `r.content.world.regions`. |
| `model(name, fn)` | Local movable template. Spawn it explicitly at runtime. |
| `space(mask, fn)` | Group geometry for portal visibility. Mask zero is shared. |
| `lod(detail, fn)` | Distance-cull small details. Higher positive numbers disappear sooner. Zero keeps primary geometry. |

The optional `SurfaceUV` mapping for a grid or drape takes either a pair of repeat counts or a function `(u, v, localPoint) => [s, t]`. The point is in the surface’s local frame before `at` transforms. For example, `(u, v, p) => [p[0] / 2, p[2] / 2]` projects the same two-metre pattern over neighbouring undulating horizontal patches in one frame.

`Materials.add(name, source, options)` takes an RGB integer, an image path or encoded image bytes. For example, use `await assets.add('limestone', 'stone.png', { size: 2, height: true, strength: 1.6, properties: { rough: 0.72, density: 8 } })`. One repeat then covers two metres. A pair of numbers sets different horizontal and vertical repeats. Supply a grayscale height image instead of `true` for measured relief. An optional tangent-space normal image supplies red and green slopes. The blue channel in the compiled relief map holds height. The compiler estimates linear albedo using the nontransparent pixels.

Set `kind` to `Kind.solid`, `Kind.cutout`, `Kind.decal` or `Kind.glass`. Use `FX.base` for a neutral surface. `FX.wall`, `tile`, `ground`, `iron`, `enamel`, `fabric`, `leaf`, `canopy`, `pane` and `glow` choose more specific responses. `FX.canopy` uses the cutout path for wind. Use `FX.floor` or `FX.pool` for intermittent puddles and `FX.water` for continuous water. Match a horizontal patch to a height in `mirrors` and set `wet` between zero and one.

Add `properties.finish` to opt into physical materials. A name shares edits across matching faces and actors. Use `r.finishes.get('Slate')`, `set('Slate', { puddles: 0.65 })` or `reset('Slate')` in the room above. See [Surfaces and light](finishes.md) for all controls, packed textures and working examples.

For a window, specify `{ kind: Kind.glass, fx: FX.pane, rect: [0, 0, 1, 1], trace: false }` and a lightly tinted texture. The pane shader mixes transmission with a Fresnel-weighted room capture, surface streaks and a sun highlight. Leave an actual opening in the opaque wall for light to pass through.

Set `density` in lightmap texels per metre on large rectangular surfaces. Start at 6–12 for walls and floors. Tiny patches, curved meshes, materials at zero density and movable models use probes. Set `trace: false` on detail that should not block indirect paths. Only solid, traceable static faces enter the solver. Thin foliage can still cast direct shadows. Saturation in the baked field starts at four linear units per channel.

Use `keepShape: true` for small parts that carry other objects, such as thin cables suspending a sign. The compiler copies those triangles to the reduced mesh used for reflections and distant detail. For a badge on folded cloth, generate both layers from the same grid and enable `keepShape` on both materials. Apply it locally to keep the triangle count low.

### Contact shadows

The example sets `contactRadius: 0.3` on the world. The baker traces visibility over the nearest 30 cm, with up to 96 samples per point. Small props can then shadow the floor at their feet even when they fall outside the screen. A separate single-channel map samples the same charts at up to four times the linear resolution. The map is cropped to the used rows. Uncharted static surfaces receive a per-vertex value. Each sky shares this data.

Choose a radius in metres greater than zero and at most four, or omit it to skip this pass and the extra download. Static solids cast by default, except for untraced atlas details. Use `castContact: false` for paint or a printed mark. Use `castContact: true` for an untraced loose sheet with its own silhouette. The short rays treat each casting triangle as opaque, including transparent texels. Projected decals and movable actors are excluded.

After changing geometry, cook the world again. The normal bake refreshes contacts and all lighting states. Use `npx tea-bake atrium --contacts` to replace only contacts and `npx tea-bake atrium --sky=dusk` to update only one lighting state. Keep both `contacts.tea` and `contacts-sm.tea` alongside the compiled world on the server. Each client downloads one size.

## 4. Lighting and performance

- `sun.direction` points **toward** the sun. `sun.energy` supplies linear direct radiance scaled for the Lambert convention. `sun.sky` supplies sky irradiance for the baker. `skyColor` and `fog` control the visible atmosphere. Fit the orthographic shadow rectangle around both casters and receivers.
- The C++ baker builds a binned surface-area BVH, traces cosine-weighted paths, explicitly tests the sun at indirect hits and denoises individual charts with edge-aware filters. Direct sunlight on the primary surface is evaluated in GLSL. The static scene’s depth map is cached. Balanced, High and Ultra search for nearby blockers to widen the filter as the gap between caster and receiver grows. Tune `r.look.softness` to change the apparent solar disc. Compact uses a fixed five-tap filter.
- Place the probe lattice throughout the walkable volume. Each sample stores six directions. The shader interpolates lighting in space and weights the signed faces by the squared normal. The grid limit is 256 × 42 × 256, with six faces stacked along Y. A single lightmap can be up to 4096². Prefer smaller grids and atlases for phones.
- Room captures use box-projected cubemaps. The renderer refreshes one room at a time during changes in light and refreshes the set when a transition ends. Use up to three volumes. Put each center away from walls. Up to two horizontal planar reflections update as the camera or reflected models move. The mirror pass projects the visible receivers to restrict its viewport, uses the reduced mesh and avoids recursive reflections. For room culling, a ray can pass through a doorway on its way to the water and through another doorway after the bounce. Author each physical opening once. A stationary view can reuse the previous reflection.
- Add `dustVolumes` to the world settings for denser airborne dust inside buildings. Supply up to eight boxes as `[minX, minY, minZ, maxX, maxY, maxZ]` in metres. The extra particles fade at the edges, drift in world space and catch sunlight, indirect light and the flashlight. Overlapping boxes do not double their density. Compact uses fewer particles in the same draw. Set `r.look.dust` to zero to skip it.
- `r.setLight(slot, light)` changes one of eight unshadowed local emitters. For example, `r.setLight(0, { position: [1, 2, 0], color: [3, 1.4, 0.4], range: 4 })`. Pass `null` to remove it. `r.flash` controls the camera-mounted light with its own shadow map. Moving actors cast into a separate sun map. Dynamic lights and actors do not contribute new diffuse bounces.
- The shader computes GGX specular, tangent-space detail, material wear, screen-space ambient occlusion and ray-marched scattering. WebGPU keeps scene radiance and temporal color in half-float buffers. WebGL 2 can use half-float lighting or a bounded encoding in RGBA8. The [presentation mode](#webgpu-and-hdr) is independent of internal lighting precision.
- `r.look` exposes exposure, indirect light, shafts, shadow strength and softness, density, AO, water, wind, dust, contrast, grain, flare, vignette and bloom. Set `inspectable: true` only for diagnostics, then set `r.channel` and `r.divider` between 0 and 1 to compare the selected channel to the final image. The exported `channels` lists valid names.
- With `visibility` enabled, assign each space one unique positive bit and one or more bounds. A portal supplies two space bits and the bounds of the opening. Use the same bits for geometry inside `space()`. Doors, broken windows and roof openings all count. Missing portals can hide objects that should be visible. The compiler stores full and reduced indices in a shared mesh. The renderer combines adjacent visible ranges and submits the remaining ranges together on WebGL drivers supporting `WEBGL_multi_draw`. WebGPU encodes indexed draws for the visible ranges and instances repeated opaque model parts. Each instance retains its own transform and motion history. Compact and Balanced switch to reduced indices for distant geometry. High and Ultra retain the full mesh for the main view.
- For a draft use `npx tea-bake atrium --quick` with six samples and two bounces. The normal bake uses 96 samples and four bounces. Set `SAMPLES`, `BOUNCES` and `THREADS` to tune quality and CPU use. At high sample counts the level build is intentionally much slower than starting the game.

### Alternate lighting and static lamps

A level may have multiple lighting states. Give each a lowercase name in `skies` when you construct the world. The following property can go next to `sun` in the room above.

```js
skies: {
  dusk: {
    sun: { direction: [-0.73, 0.32, 0.62], energy: [0.96, 1.53, 2.46], sky: [0.18, 0.26, 0.47] },
    shadow: { target: [0, 1, 0], width: 21, height: 20 },
    fog: [0.013, 0.024, 0.047],
    skyColor: [0.018, 0.046, 0.16],
    horizon: [0.57, 0.34, 0.32],
    lamps: [{ position: [1, 2.1, -3], color: [3, 1.2, 0.4], radius: 0.08, range: 6 }]
  }
}
```

The same `lamps` array works on the primary environment. Each of up to 64 sources has an effective radius in metres, linear diffuse intensity at one metre and a falloff range. Larger radii soften shadows. The offline solver samples the projected disc, tests visibility to the emitter, and integrates direct diffuse light and subsequent bounces into the shared chart layout and probes. A lamp does not occupy a runtime point-light slot. Its contribution is static. Moving objects pick up that irradiance, but will not cast new shadows into it. Add a visible bulb separately. A material with `fx: FX.lamp` and `trace: false` glows whenever the active state has baked lamps. `FX.glow` stays luminous in every state.

After cooking, `tea-bake atrium` builds all states. Use `tea-bake atrium --sky=dusk` to update just one. The primary state is called `default`. Set `sky: 'dusk'` at startup or call `await r.setSky('dusk')` for an immediate cut. In a clear, static scene this keeps a single lightmap and probe pair on the GPU. The loader stages and validates new data before swapping it in.

### Continuous time

The renderer owns a 24-hour clock. A new scene starts on its chosen sky with time held. One-bake worlds get a starter path with tinted moonlight, sunrise, midday and evening. Meridian uses this path. For a world with several bakes, define `dayCycle` on the world settings. Use at least two keys, sorted by decimal hour in the half-open interval [0, 24). Each key names `default` or an entry in `skies`. Without explicit keys, the renderer spaces the states evenly starting with `default` at noon.

The following track uses the two skies in the room above. A key can override the direction toward the light, multiply the direct and indirect colours or set the moon and star weight with `night` from 0 to 1. Reusing an existing sky costs no extra bake. For richer interiors, bake distinct times so bounce colours and local light sources follow the scene.

```js
const dayCycle = [
  { hour: 0, sky: 'dusk', night: 1, ambient: [0.2, 0.3, 0.45], direct: [0.1, 0.18, 0.25] },
  { hour: 6, sky: 'dusk', direction: [0.9, 0.12, 0.23] },
  { hour: 12, sky: 'default' },
  { hour: 17.5, sky: 'default', direction: [-0.87, 0.24, -0.36], direct: [1, 0.6, 0.4] },
  { hour: 19.5, sky: 'dusk' },
]
```

With a live renderer `r`, call one of these commands when the player changes the time. Each promise resolves when the command is ready to run. The transition then advances during rendering. A later request that supersedes a pending one makes that promise resolve to `false`. A load error rejects the promise and leaves the previous light in place.

```js
await r.setSky('dusk', 3)      // Move to the named key over three seconds
await r.setTime(16.5, 2)       // Or move to 16:30 along the shorter arc
await r.setDayCycle(300)      // Or run a five-minute day from the displayed hour
await r.setDayCycle(0)        // Hold the current time
```

A manual seek stops automatic time and retargets from the current position. Read `r.environment.clock.hour`, `destination`, `daySeconds`, `transitioning` and `night` for UI. A named sky prefers its unmodified key, then its first use. A sky absent from the track supports an instant cut. During a timed seek, `r.sky` keeps the last settled name. During a running day it reports the nearest key. Rendering a still holds the clock and weather fixed for every sample. `DayClock` is also available for standalone simulation.

For a multi-bake game, `await r.environment.prepare()` optionally stages the full timeline in advance. Otherwise the first dynamic command does this on demand. The renderer packs the lightmaps into one 2D texture and probes into one 3D texture. Both must fit device dimensions. Budget roughly four bytes per packed texel or probe lobe on the GPU, plus decoded staging storage. Size grids for the whole timeline on phones. Per-frame work mixes linear irradiance between adjacent keys, follows a smooth solar path across midnight, and refreshes the cached shadow when the light moves. The changing indirect light is an interpolation of offline samples. It cannot solve new diffuse paths through a moving object.

### Weather and shelter

```js
r.environment.weather.lightning = !matchMedia('(prefers-reduced-motion: reduce)').matches
await r.setWeather('rain', 4)
```

Use `clear`, `cloudy`, `rain` or `thunderstorm`. The duration defaults to 3.5 simulation seconds. Passing zero cuts to settled conditions, including ground moisture. A gradual return to clear skies leaves wet surfaces to dry. Weather can change during any time transition. Read `preset`, `transitioning`, `clouds`, `rain`, `storm`, `wetness`, `wind` and `flash` on `r.environment.weather`. The two transition channels cancel independently. Standalone simulations can use `new WeatherSystem(seed)` with `set` and `advance`.

For stronger changes in bounce light, bake a diffuse sky with zero direct energy and set the world's `overcast` to that sky's name. It supplies the third irradiance contribution under cloud cover and during lightning. Other worlds adjust their existing light in the shader. Stillwater uses five time-of-day bakes and the additional overcast state.

The compiler rasterizes static roofs, glass and other solid geometry over the probe grid. It excludes decals, cutout foliage and actor templates. Keep the whole playable area inside this grid. The first rainy forecast loads `rain.tea`. Query `r.environment.shelter?.openAt(x, y, z)` at a point or `exposure(x, y, z)` around the listener. This top-down field handles skylights and overhangs. It cannot follow moving shelters or model rain blowing sideways through windows. Older levels without the field should be recooked before using rain indoors.

For audio, construct a `WeatherSound` on a user-activated `SoundStage`. Update it with the listener's exposure and route the engine's delayed thunder event to it. `onLightning` is optional and receives a strike when flashes are enabled. Disabling flashes still permits thunder. The strike angle is measured from +X toward +Z and the distance is in metres.

```js
const sound = new WeatherSound(stage)
const { weather } = r.environment
weather.onThunder = strike => sound.thunder(strike, walker.pose.yaw)
// In your frame callback, at the listener's head height
const { x, y, z } = r.camera.position
sound.update(weather, r.environment.shelter?.exposure(x, y, z) ?? 1)
```

### Prints on walls

For wall paint, posters and similar prints, import `fitDecals` from `@tea-engine/core/author`. After building the walls and trim, call `fitDecals(level, { select: face => face.mat.layer === paintLayer, depth: 0.08 })`. Start the print just in front of the outermost trim. The authoring pass projects it back onto parallel, convex surfaces up to `depth` metres away. It cuts out door openings and carries the original texture coordinates across tile and plaster. The optional `receive(surface, print)` filter limits the eligible surfaces. The default `gap` is 2 mm. Keep it slightly larger than one quantization step in the cooked world.

The returned array gives the supported fraction of each print in authoring order. A completely unsupported print raises an error before any changes apply. Use flat, convex, uncharted static faces for the prints. A physical sign still needs its own case or bracket.

The compiler separately looks for a lightmap chart covering each piece. Its maximum search distance is 7.5 cm for decals and 1.2 cm for opaque atlas labels so the recessed wall behind a sign cannot darken its face. Surfaces without a suitable chart use the probe field.

A large framed image seen across a long hall can flicker when the depth buffer rounds the wall and image to the same depth. For a solid rectangular print with atlas UVs, its own light chart and an actual frame, use a material such as `{ rect: [0, 0, 1, 1], trace: false, density: 6, printLift: 0.034 }`. The optional positive distance in metres moves the drawn panel along its normal and leaves the chart at the authored backing. Size the offset to fit inside the frame. It requires a flat, non-casting rectangle without custom vertex normals. Check the packed result at the farthest viewing point and along both edges. For paint directly on walls, continue to use `fitDecals`.

## 5. Inspect and tune a scene

The starter already provides a separate `/lab.html`. In another Vite project, create a dedicated HTML page with the same viewport metadata as the game. Leave the body empty except for `<script type="module" src="./lab.ts"></script>`. Add both `index.html` and `lab.html` to `build.rollupOptions.input` in the Vite config to include the inspector in a build. It uses the same asset directories as the game.

Save this companion to the atrium example as `lab.ts`.

```ts
import { inspectWorld } from '@tea-engine/core/inspector'

await inspectWorld({
  title: 'Atrium',
  world: 'atrium',
  viewpoints: {
    Entrance: [0, 0, 4, 0, 0],
    Corner: [4, 0, -4, -0.05, 2.36]
  },
  setup(r) {
    const halo = r.actors.spawn('halo')
    halo.position.set(0, 1.6, 0)
    return seconds => {
      halo.rotation.set(0.73, seconds * 0.6, seconds * 0.35, 'YXZ')
    }
  }
})
```

Each viewpoint lists the player's X, Y and Z at foot level, pitch, yaw and an optional flashlight flag. The optional `setup` callback runs once and can return a function of elapsed time and delta time. The page discovers baked lighting states from the level. Use `skies` to give them readable labels, `look` to supply a starting preset, and `base` or `read` for alternative asset locations. The result exposes `runtime`, `input`, `walker` and `dispose()`.

- Named finishes appear in the Materials panel. Use `?materials` to open it. Compare wetness, metalness and clearcoat with the corresponding inspector channels. The inspector accepts the same `backend` and `output` options as the runtime.
- Drag the divider to compare a render pass against the final image. **B** hides or restores the split. **F** toggles the flashlight. **L** cycles lighting states. The camera button saves the visible render without interface elements.
- Select **Day cycle** under **Time of day** for a one-minute day. Select a named sky to hold it. **K** changes the weather. **Adjust look → Environment → Weather** provides the same choices. The preview weather and clock are independent of saved look presets.
- Choose **Adjust look** or press **T**. The first tab adjusts exposure, eye adaptation, contrast, bounce light, occlusion and sun shadow strength and softness. The other tabs control atmosphere, wet reflections, vegetation, dust and photographic effects. **Original** or **O** temporarily restores the starting settings. Closing the panel keeps edits for this session and restores the previous split.
- **Save preset** downloads a JSON object with all sixteen look parameters. **Load preset** accepts full or partial objects, checks every field and leaves the previous look in place on error. **Reset** restores the starting look. Presets do not contain the lighting state, camera pose, player data or assets.

To use the result in your own game, import the saved JSON in Vite with `import preset from './atrium-look.json'`, then apply `Object.assign(r.look, preset)` before starting the runtime. In the starter, replacing `sun-court-look.json` updates both pages. Numeric look adjustments do not require a bake. The renderer refreshes wet reflections immediately and updates room cubemaps after changes to GI or sun shadow strength settle. Editing the sun direction or the physical intensity of a static lamp still requires the offline lighting step.

## 6. Runtime reference

| API | Use |
| --- | --- |
| `TeaRuntime.create(canvas, options)` | Load a world. Optional `base` is a URL prefix ending in a slash. Optional `read` maps paths to a Promise of a Response. `embeddedAssets()` reads the single-file build’s asset template. |
| `app.start()`, `stop()`, `dispose()` | Start, suspend or release the renderer. Dispose the input, audio and photo archive separately. |
| `app.before`, `app.after` | Callbacks receive elapsed seconds and a clamped frame interval. `app.timestamp` is the original browser timestamp in milliseconds. |
| `app.limit`, `app.choose(tier)` | Zero follows display refresh. Positive limits suit menus. Choose automatic or a fixed tier. |
| `app.onContext`, `app.onError` | Pause input on graphics loss. Restoration invalidates shadows, captures, exposure and history. |
| `r.backend`, `r.output`, `r.hdrHeadroom`, `r.lost` | Active renderer, canvas range, peak highlight control and loss state. |
| `r.screenBounce` | Set from 0 to 2 for an additional short-range diffuse bounce on WebGPU with `hybrid: true`. The default 0 disables the compute pass. See [Surfaces and light](finishes.md#nearby-reflections). |
| `r.finishes` | Read `names`, `get(name)`, `set(name, patch)` or `reset(name)` to inspect and tune a cooked material. |
| `r.camera`, `r.motion` | Perspective camera and optional screen-space blur vector. Update the projection matrix after changing field of view. |
| `r.setTime(hour, seconds?)`, `r.setSky(id, seconds?)` | Hold or smoothly seek a decimal hour or named sky. Both default to an instant change. |
| `r.setDayCycle(seconds)` | Run a full 24-hour loop in this many simulation seconds. Zero holds time. |
| `r.setWeather(preset, seconds?)` | Change cloud cover, precipitation and wind independently of the clock. |
| `r.environment` | Access the clock, weather events, shader lighting and optional shelter queries. |
| `r.resetHistory()`, `r.invalidate()` | Clear temporal state after a camera cut. Invalidate also refreshes static lighting caches. |
| `r.actors.spawn(name)` | A transform group sharing its template’s geometry. Set position, rotation, scale, visibility, `casts`, `reflected` and `pickable`. Parent with `parent.add(child)`. |
| `r.actors.pick(ray, maxDistance?)` | Closest actor bounds along a normalized Three.js ray. Check `CollisionMap.clear` for intervening static walls. `despawn` removes the actor and descendants. |
| `r.water.wetness(point)`, `disturb(point, strength?)` | Query a foot or drop position and optionally make a wave. Simulated surfaces take priority. Wet materials retain their six wavefronts. |
| `r.water.add(options)`, `remove(surface)`, `clear()` | Register a `WaterSurface`, detach one, or erase local disturbances across all surfaces. |
| `r.stats`, `FrameMeter` | Resolution, internal lighting format (`hdr`), draw calls and triangles including auxiliary passes. Call `meter.add(elapsedMilliseconds, previousStats)` then `finish()` to report FPS and the 95th percentile frame time. |
| `Walker` | Fixed 120 Hz walking with sliding, stairs, gravity and optional head motion. Use `place` for teleports. The optional `onStep` receives pose, running state and landing state. This controller uses static boxes and upright players. |
| `Navigation` | Construct from a collision map and level bounds. `path(from, to)` finds a walkable multi-level A* route or returns an empty list. Positions are at foot height. |
| `ExplorerInput` | WASD, Shift, arrow keys, two-thumb touch, drag or pointer lock. `resume(true)` must run during a user gesture. Connect `onAction`, `onTouch` and `onRelease`. Pause via `release()`. |
| `input.bind(button, 'KeyF')` | Connect an on-screen gameplay button to `onAction` or pass a callback directly. This handles finger release even during another touch, keyboard activation and mouse clicks. Apply `touch-action: none` to gameplay controls. Bindings are active between `resume` and `release` and removed by `dispose`. |
| `SoundStage` | Create on a user gesture, call `volume(0.6)`, then use `note`, `rustle`, `wind` and `drone`. Voices have pan and a send to a procedural room response. An offline audio context and clock are optional. |
| `r.optics` | `fStop` selects the aperture. Zero disables blur. Set `focalLength` and `sensor` in millimetres. `focusDistance` is in metres. Zero enables centre autofocus. |
| `await r.renderStill({ maxSide, samples })` | Returns a new canvas of the 3D view without HTML overlays. The optional sample count is 1, 4 or 8. Four samples at fixed time and exposure are the default. |
| `r.canRenderEXR`, `await r.renderEXR({ maxSide, samples })` | Check availability, then capture a scene-linear OpenEXR `Blob` for compositing or grading. The same size and sample limits apply. |
| `PhotoArchive` | Open with a per-game database name. Call `await photograph(r, id)` to capture a still with a JPEG and thumbnail, then `put` its result. For a live-resolution copy call `photograph(canvas, id)` during `after`. Check `persistent` to warn about session-only storage. Use `remove` and `dispose` to release data and URLs. |

For a camera with selective focus, set `r.optics.fStop = 1.8` or `4` and call `r.optics.matchCamera(r.camera)` after updating the projection matrix. That derives the physical focal length from the film gate, aspect and field of view. The default gate is 36 mm on the longer side. In automatic focus mode the renderer meters the median depth at the centre of the image. Let it settle, set `r.optics.locked = true` to hold that distance and move the camera to reframe. Set the lock to false to resume. A positive `focusDistance` overrides the meter. Resetting camera history also clears the held reading.

Depth of field uses two optional half-resolution passes in linear light. The shader estimates a signed circle of confusion for each surface. It integrates separate near and far layers over a sampled aperture, before tone mapping. Blur is limited to 1.45% of the longer side, up to 48 pixels in radius. This screen-space estimate uses the depth of the visible opaque surface. It cannot reveal hidden geometry behind a blurred edge or focus independently on the virtual image in a reflection. Use `fStop = 0` for the fastest, fully sharp walking view.

A still keeps the camera aspect ratio. Its default long edge is 2,560 pixels on desktop, with an explicit limit of 3,840. Compact and mobile cap the result at 1,600 pixels and 1.2 megapixels. The requested size can be reduced to fit the pixel budget and the GPU's texture limit. Wait for one capture before starting another. Use this for photographs or inspection because each sample renders a complete frame.

### Export a linear HDR photograph

The camera button in Tidewater calls `await r.renderEXR({ maxSide: 1920, samples: 4 })` when `r.canRenderEXR` is true. WebGPU and WebGL 2 with floating-point colour buffers (`EXT_color_buffer_float`) can capture EXR on an SDR screen. Encoded compatibility mode cannot. A direct call on an unsupported device rejects. For an ordinary photograph, use `await jpeg(await r.renderStill())`.

The ZIP-compressed OpenEXR holds half-float RGBA samples in the engine's linear RGB space with sRGB primaries. It includes reflections, water, depth of field, fog, mist and scattering. Sampling happens before exposure, bloom, lens flare, film response, noise and the display transform. The inspector split and HTML controls are excluded. Values are relative scene radiance, independent of the canvas headroom. Open the file as linear RGB and choose a view transform or exposure in the editor.

Only the first EXR request loads the encoder. To download, pass `URL.createObjectURL(blob)` and a filename ending in `.exr` to `download` from `@tea-engine/core`. Revoke the URL once the browser has started the download. See `examples/water/main.ts` in the engine checkout for a camera that falls back to JPEG.

All tiers combine a spatial edge filter with subpixel sampling over time. Compact uses a smaller history neighbourhood. The other tiers bound reprojected history against local color variance. Reset history after teleporting the camera.

Automatic mode starts at High on desktop and Compact on coarse pointers or low-memory devices. It bounds pixel count, averages frame intervals, temporarily lowers resolution and can reduce the render tier under sustained load. Resolution recovers slowly when there is headroom. It backs off when smaller frames do not improve presentation time. Explicit tiers use fixed render budgets. Texture dimensions are selected once at load time. Use `small: true` to force the 512² library or `compat: true` to exercise the encoded color path.

For the smallest devices profile on the actual browser. A simulated viewport is useful for layout and input testing, but its graphics driver still runs on the host computer.

### Interactive cloth

The renderer exposes a `ClothField` at `r.cloth`. Call `r.cloth.add(options)` to hang a sheet on a rail, pin the edge of a banner or drape fabric over a prop. The browser package exports `Cloth`, `ClothField`, `ClothOptions`, `ClothCollider`, `ClothContact` and `ClothSweep`. To bounce a ball, call `r.cloth.sweepSphere(start, end, radius)` before moving it. The [cloth guide](cloth.md) covers dimensions, pins, collisions, picking, resets and independent simulation. In the engine checkout, try **C** and **E** at `/water.html#drift`.

### Interactive water

Follow the [water guide](water.md) to add a puddle to Sun Court or connect a boat, beach or mountain stream to a surface. The Atrium above also includes a shallow puddle.

The renderer owns a `WaterField` at `r.water`. Call `r.water.add(options)` once per body to register a `WaterSurface` for automatic simulation and rendering. Call `r.water.remove(surface)` when leaving the scene. The browser entry exports both classes, `WaterOptions`, `WaterVolume`, `LiftOptions`, `Waterfall`, `WaterfallSimulation` and `waterTerrain`.

For a pool, author a visible bed and solid walls. Put a mirror at the resting waterline and leave that plane free of solid geometry. This example assumes a bed at Y = −0.6 and a lip three metres above the water.

```js
const pool = r.water.add({
  center: [0, 0, 0], size: [8, 12], depth: 0.6,
  resolution: 128, clarity: 2, swell: 0.015,
  waterfalls: [{ lip: [0, 3, -5.8], width: 1.8, velocity: [0, 1.25], flow: 0.72, spacing: 0.115 }]
})
pool.prime(1)
pool.disturb(1, 2, 1.5, 0.4, 0.3)
```

| Option or method | Behaviour |
| --- | --- |
| `center: [x,y,z]`, `size: [width,length]` | World metres. The grid covers X and Z. Center Y is the rest level. `depth` sets how far below it a foot can disturb water and limits local displacement. |
| `resolution`, `speed`, `damping` | Use 8–384 cells along the longer axis, default 112. Ripple speed is in m/s, damping in inverse seconds. Smaller cells and faster waves require more fixed substeps. Reduce resolution or speed if the stability limit would exceed 480 Hz. |
| `contains(x,z)` in options | Static wet footprint sampled at creation. Use dry cells for solid obstacles. A continuous wall must be thick enough to cover grid cells. Closed boundaries reflect ripples. |
| `swell`, `direction` | Peak open-water amplitude in metres and main travel angle in radians from +X towards +Z. Twelve crossing waves travel at speeds set by their wavelengths. Both `heightAt` and the mesh use the same waves. Moving patches of wind add finer ripples to the reflections. |
| `ocean: true`, `surface.follow(x,z)` | Extend swell to the far plane. Move the interactive grid with a boat or camera and preserve overlapping wakes. Call before adding wakes. Local disturbances dissipate at the border. Open water has no static mask. |
| `seabed(x,z)` | Optional static bed elevation in world metres for an ocean. This selects four waves with a dominant breaker that steepens over the shallows. Use the same profile to author the sand and keep the breaking zone inside the interactive grid. See `examples/water/beach.ts` and `/water.html#shore`. |
| `color`, `clarity` | Linear RGB scattering tint and transmission distance in metres. Match one of the world's two optional mirror heights within 25 mm of the rest level. Other elevations use room captures or the sky. A mirror dedicated to one visible basin follows its changing level. |
| `refraction`, `caustics`, `bubbles` | Strength of screen-space ray deflection, intensity of moving light patterns and density of automatic bubbles. Each takes 0–4 and defaults to 1. Zero disables the corresponding contribution. |
| Underwater lighting | Up to eight basin slots apply caustics to lit geometry within the basin depth before refraction. Local shadows, swell and impacts affect the pattern. Oceans, masked shores and additional basins use the visible scene colour and depth. |
| `causticReach` | Height in metres for light reflected onto nearby walls and ceilings. Defaults to 0. The first four finite basins with active upward projections get priority for the eight slots. Each projects from its rectangular footprint. |
| `surface.aerate([x,y,z],count=24,spread=0.13)`, `bubbleCount` | Inject rising air below the moving surface in a radius in metres. Returns the accepted count. Explicit injections also work with automatic bubbles off. Each surface holds up to 1,536 live bubbles. |
| `surface.submerged(point)`, `r.water.mediumAt(point)` | Test a world position against the bed and waves or a lifted body. The field returns the first matching surface or `undefined`. Use `surface.volumeAt(point)` to get a suspended body specifically. |
| `surface.lift(x,z,options)`, `surface.volumes` | Take water from a finite basin. Supply `radius` in metres (0.015–10), optional world `target`, `velocity` in m/s and downward `gravity` in m/s² (0–100, default 0). Returns a `WaterVolume`, or `undefined` for a dry spot, more than 128 bodies or a total reservation over half the basin volume. Oceans reject lifts. |
| `submergence`, `cohesion` in lift options | Initial centre depth below the local surface in metres (default 0) and the slow join width in local radii (0–1.5, default 0.36). A fast crossing narrows the join. Zero turns it off. Volume and entry speed drive the splash, outward wave and rebound. |
| `spillTo`, `floor.elevationAt(x,z)` | Pass the optional `WetFloor` from `r.water.wetFloor(options)` to a finite basin. Its outer edges shed wash above the adjoining floor elevation, and spray wets the floor where it lands. The floor tracks this film separately from basin volume. `elevationAt` returns ground height in world metres or `undefined` for a sealed or missing cell. |
| `volume.hold(point)`, `impulse(delta)`, `release(gravity=9.81)` | Attach a damped spring, change velocity in m/s or remove the anchor and set gravity. The spring and gravity act together. Inspect `position`, `velocity`, `radii`, `volume` in m³ and `contains(point)`. Use `r.water.disturb(point,strength)` for a local push. |
| `waterfalls` | Each outlet emits water across its `width` in metres, perpendicular to its initial XZ `velocity` in m/s. `lip` marks the bottom center of the outlet. `flow` is the supply in m³/s. It defaults to a stream 0.28 m deep. |
| `surface.falls[i].flow`, `surface.prime(seconds)` | Set the rate to zero to stop the inlet while the water already in motion drains. Set a positive rate to restart. Simulate up to 30 seconds synchronously before the first draw with `prime`. |
| `surface.heightAt(x,z)`, `contains(x,z)`, `foamAt(x,z)` | World elevation or `undefined` on dry land, wet membership and simulated surface foam from zero to one. Sample several positions to drive a floating prop. Exposed sand with lingering foam still returns `undefined`, `false` and `0` respectively. |
| `surface.disturb(x,z,strength=1,radius=0.24,foam=0)` | Apply a local vertical impulse. Positive strength depresses the center. Radius is in metres. Returns false outside the interactive area or on dry land. Strong point impacts add a short spray of droplets and fine rings over the evolving wave grid. The most recent eight contacts retain this extra detail. |
| `surface.push([x,y,z],[vx,vz],[nx,nz],radius,dt)` | Displace water with a moving face. Supply its current world point, horizontal velocity in m/s, outward XZ normal, radius in metres and elapsed seconds. Only the submerged part moving into water generates a crest, a trailing trough and, at speed, spray. The normal is normalized internally. |
| `surface.wake(x,z,vx,vz,width,dt,strength=1)` | Emit a continuous trail at the current position from horizontal velocity in m/s, width in metres and elapsed seconds. Scale the trail with a positive strength or set it to zero to disable it. |
| `r.water.surfaces`, `surface.clear()` | Iterate registered bodies or clear one grid, including its waterfalls and counters. Clearing preserves swell and source rates. Removing the last surface frees the extra render target on the next draw. |

Basins have one height per cell. A [lifted volume](water.md#lift-water-and-swim-through-it) withdraws water locally as it emerges and deposits it at the landing site as it re-enters. The change propagates over the wave grid. Use `heightAt` for the moving waterline and `level` for the mean relative to `restLevel`. The latter accounts for the exposed cap of each volume-preserving body. The rounded transition is a surface approximation. Use `surface.volumeAt` or `submerged` to include it in a point test. Independent bodies can overlap and pass through solid level geometry. Outside the wet mask a falling body returns silently below the mean level. `clear()` restores the basin and discards all lifted bodies and bubbles. Games own buoyancy, obstacle masks, swimming and collision.

The renderer supports views from both sides of the interface. Underwater absorption follows the distance from the eye to the first visible surface. Refraction samples a shared scene color and depth copy. Suspended bodies use a second copy after the pool. Screen-space rays cannot recover occluded geometry. Use reflection volumes for indoor views. Each grid has its own CPU simulation and texture. Keep small decorative wet patches on the cheaper material path.

On beaches the grid records when shallow water last covered each sample, including local disturbances. A receding wave leaves scattered foam fixed to the sand for about two seconds. The wet sheen lasts about five seconds. Both fade on simulation time. `follow` preserves this history where the old and new grids overlap and samples the bed in newly exposed rows. `clear` removes the history.

For a boat, call `surface.follow` on the ocean first, then sample the hull and apply contacts in `app.before`. For example, a bow moving towards negative Z at 4 m/s can call `surface.push([x, y, z], [0, -4], [0.6, -0.8], 0.75, dt)` on its right face. Use the opposite X normal at the left contact. Place the points below the waterline at their actual draft so they can lift clear of a wave. Include turn velocity at each point. Call `wake` separately at the stern for propeller wash. The Ocean and Sea demos show this in `examples/water/main.ts`.

#### Water over rocks

Each `WaterfallSimulation` advances parcels in three dimensions under gravity, short-range pressure and viscosity. The renderer reconstructs a closed surface from the parcel density. Faster parcels stretch along their direction of travel so thin jets can separate around a rock. The local velocity carries ripples and air bubbles over each ledge. Clearer parts of the stream refract the rocks behind them. The renderer keeps up to 0.4 seconds of parcel history so a primed fall can draw a continuous stream on its first frame.

Separate droplets appear along the edges and collisions generate spray and drifting mist. At the landing sites, impact momentum carries foam out into the basin while ripples propagate independently. The receiving basin retains its mean level as water arrives.

For a long course, pass `bounds: [minX, minY, minZ, maxX, maxY, maxZ]` enclosing the lip, the entire path and the landing area. Include headroom for the inlet and spray. Supply a static `bed(x,z)` that returns world Y. Tidewater creates it once with `waterTerrain(r.content, [-64, 0, -9, -44, 16, 24], 0.045)` and reuses it to mask the lake. This samples the highest static solid triangles in the region on a 4.5 cm grid. The solver and fragment shader use the same heights for collisions and rock contact. Limit each grid axis to 2,048 samples. It excludes moving models, glass and decals. Keep roofs outside the sampled Y range. A single height at each XZ cannot represent a tunnel. Small features need finer sampling. See `examples/water/stream.ts` in the engine checkout.

Each parcel carries `spacing ** 3` m³. Spacing defaults to 0.12 m and ranges from 0.025 to 1 m. Each fall supports 8,192 active parcels and up to four million density samples. Increase spacing for a large domain or when the inlet reaches capacity. Use `count` and `volume` for active water, `collisions` for hard bed impacts and `emitted`, `delivered` and `escaped` for cumulative m³. The last counter includes parcels leaving the bounds or remaining trapped for 20 seconds. At any time, `emitted = volume + delivered + escaped` within floating-point precision.
