# TeaEngine game development playbook

Use this guide when building a game with **TeaEngine 0.3.0**. It follows a project from a blank brief to a tested browser build. The companion **engine reference** contains complete implementations of a room, a browser entry and an inspector. Find it at `docs/engine.md` in the starter or source checkout, and `README.md` in the installed SDK. [Relay](relay.md) is a runnable, tested replacement for the starter's gameplay.

| What you need | Start here |
| --- | --- |
| Start a project, choose a package, find a file | [1. Bootstrap](#1-bootstrap) |
| Understand what the CPU and GPU do | [2. How the engine works](#2-how-the-engine-works) |
| Make a small game first | [3. First playable build](#3-first-playable-build) |
| Change rooms, collision, props, texture maps or prints | [4. Build a world](#4-build-a-world) |
| Set light, time, water, weather or visibility | [5. Light the world](#5-light-the-world) |
| Decide which commands to run after an edit | [6. Cook and bake](#6-cook-and-bake) |
| Implement input, interactions, progression, audio and saves | [7. Run the game](#7-run-the-game) |
| Profile, debug or fix a visual artifact | [8. Diagnose a scene](#8-diagnose-a-scene) |
| Test, ship and brief the next agent | [9. Ship and hand off](#9-ship-and-hand-off) |

## 1. Bootstrap

TeaEngine works best for rooms, courtyards, connected buildings and other scenes where architecture remains in place. It supplies WebGPU and WebGL 2 renderers, offline scene compiler, native lighting solver, first-person controller and browser services. Your game owns the rules, menus, camera direction, objectives, inventory, saves and content. For example, a movable gate needs an actor for the visible gate and a gameplay decision about when the passage is blocked. Spawning the actor alone supplies no physics.

### Choose the starting point

| What you have | What to do |
| --- | --- |
| `TeaEngine-starter.zip` | Extract into a fresh game folder. This is the shortest path to editing a working game. |
| Engine source checkout | At the repository root, run `npm ci` then `npm run starter`. Extract `release/TeaEngine-starter.zip` elsewhere. Building the starter runs the native solver. The template in `examples/starter` lacks the generated manifest, package and level. |
| Existing TypeScript and Vite project | Put the SDK tarball in a local `vendor/` directory. For version 0.3.0 run `npm install ./vendor/tea-engine-core-0.3.0.tgz` and `npm install -D tsx`. Follow the reference's Atrium example to create the room, HTML and entry. |

Use Node 22.12 or newer, npm and a browser with WebGPU or WebGL 2. In a clean extracted **starter**, run these commands from the directory containing `package.json`.

```sh
npm ci
npm run build
npm run dev
```

Open the URL Vite prints. Walk to all three chimes. Confirm that the counter reaches three and **Play again** resets the player. Open `/lab.html` on that server and switch to the west chime viewpoint. This establishes that the local dependencies, precomputed content, renderer, controls and inspector work before you change them. Stop the dev server with Ctrl+C when finished.

**Toolchain boundary.** Running, editing the rules and bundling this prebuilt game require no native lighting compiler. Changing the room and recomputing its lighting requires a C++17 compiler. Install Visual Studio C++ Build Tools on Windows, or clang++ or g++ on a supported development host. The solver runs locally during development. A player's phone only receives web assets.

### File ownership

| Starter path | Responsible for | What changes together |
| --- | --- | --- |
| `level.ts` | Offline materials, geometry, collision, regions, model templates, environments | Generated world data and matching lighting |
| `main.ts` | Startup, input, actions, actor instances, game state, feedback, restart | HUD, game-specific tests and any save migrations |
| `index.html` | Canvas, mobile stick, HUD, accessible controls, styles | Selectors and input bindings in the browser entry |
| `lab.ts`, `lab.html` | Separate inspector page, poses and preview actors | World and model IDs, camera locations, setup callback |
| `sun-court-look.json` | Tuned renderer values shared by game and lab | Import in both browser entries |
| `vite.config.ts` | Relative deployment base, ES2022 target and HTML entry points | Add every HTML entry that must be built |
| `public/<id>/`, `public/textures/` | Cooked world and shared textures | Ship together, preserve filenames and case |
| `vendor/`, `package.json`, `package-lock.json` | Reproducible local SDK install | Keep all three when copying or upgrading |
| `.work/` and `dist/` | Temporary bake inputs and production output | Regenerate from sources. Keep originals outside both. |

When changing the world ID, update the string in `pack`, the world argument to `tea-bake` in `package.json`, `TeaRuntime.create` and `inspectWorld` together. Check the inspector preset filename and both JSON imports separately. The npm package name, game title and world ID can differ. The starter's `quick` script forwards options to `relight`. It follows the bake command you set there.

A one-time example for the new world ID `quarry` is below. The first line belongs in the Node script, the second is the npm script value, and the last two are browser settings.

```text
await pack(world, 'quarry', assets.library)
"relight": "tsx level.ts && tea-bake quarry"
TeaRuntime.create(canvas, { world: 'quarry' })
inspectWorld({ world: 'quarry', ... })
```

Keep the old level until the new one works. Before distributing, review `dist/` for unused worlds or art. Vite copies the entire public directory.

### Locate the exact API

For a project built against another version, check the installed package's `exports` and `types` paths. Inspect the declaration and its imported types before guessing a method. In the engine workspace the corresponding files are listed below.

| Import | Runtime | Source of truth |
| --- | --- | --- |
| `@tea-engine/core` | Browser | `src/engine/index.ts`, then `runtime.ts`, `renderer.ts` and the relevant class |
| `@tea-engine/core/author` | Offline authoring | `src/engine/author.ts`, `world.ts`, `types.ts`, `math.ts`, `decals.ts` |
| `@tea-engine/core/compiler` | Node | `tools/compiler.ts`, `materials.ts`, `pack.ts` |
| `@tea-engine/core/inspector` | Separate browser entry | `src/lab/inspector.ts` |
| `tea-bake` | Local command | `tools/bake.mjs` and `tools/baker.cpp` |

Share IDs, plain tuples and pure functions between the app and builder. Avoid importing an executing `level.ts` into the browser. It writes files and pulls native image tooling into the dependency graph. Use `import type` for interfaces. Package consumers should import public entry points. The compiled internals and generated declarations can move between releases.

## 2. How the engine works

### From code to the GPU

```text
Development computer
  level.ts -> Materials -> texture arrays on disk
           -> World -> pack -> world.json, world.tea, rain.tea
                            -> .work/<id>*.scene -> tea-bake -> maps, probes, contacts

Browser
  canvas -> TeaRuntime.create -> load and validate world + selected texture/light set
         -> input and game state -> camera and actors -> render -> HUD and measurements
```

1. **Author.** Calls to `World` create faces, UVs, optional lightmap charts, colliders and regions. Named models are local templates. A model does not appear until spawned. Seed procedural placement so a later cook produces the same layout.
2. **Cook.** `pack` validates settings, places rectangular light charts, quantizes positions and UVs, groups draw ranges, builds detailed and reduced meshes, and writes the shelter field and solver inputs. The shape seen by a phone or a mirror may differ slightly from the original polygon soup.
3. **Bake.** The C++ solver traces diffuse paths through static, traceable solids. It writes indirect illumination to surface charts and directional samples to a three-dimensional grid. A second optional pass computes short-range contact occlusion. All sky states use the same geometry and chart layout.
4. **Load.** The runtime selects a texture size at startup, decodes the mesh, checks lighting signatures, uploads GPU data and creates the camera and rendering resources. Progress is an estimate. The progress callback can finish below 1. Enable Play when creation resolves and the game is ready.
5. **Simulate.** The browser loop calls your `before(time, dt)` handler. Move the player, resolve interactions, update transforms and set camera state here. The renderer then advances its environment and draws. `after(time, dt)` sees the completed frame.
6. **Draw.** The renderer updates visibility and relevant shadow or reflection caches, shades surfaces with direct light, baked irradiance and material detail, draws particles, and applies atmospheric and image processing. History is reused across frames. Camera cuts need a reset. HUD elements sit in HTML above the canvas.

### What changes in real time

| Effect | Built offline | Driven by the running game |
| --- | --- | --- |
| Sun and sky | Scene geometry, indirect sun and sky irradiance per lighting state | Moving direct light, cached depth maps, soft filtering, atmospheric scattering and interpolation |
| Local lights | Static lamp shadows and diffuse bounces in charts and probes | Eight unshadowed point slots, a camera light, and visible emissive materials |
| Actors | Local mesh templates and surrounding probe field | Transforms, bounds, visibility, picking, direct shadows and reflections |
| Wet materials | Eligible floor geometry, reflection heights and room volumes | View-dependent reflections, rain wetness and disturbances |
| Simulated water | Basin bed, rock geometry, walls, colliders and optional mirror heights | Displacement, wakes, foam, bubbles, immersion, suspended water and 3D waterfall flow |
| Cloth | Rails and solid supports | Pins, folds, forces, moving contacts and grabbing |
| Weather | Shelter coverage and optional overcast lighting state | Forecast blending, droplets, wind, wetting and drying, lightning and delayed thunder events |
| Movement | Static collider list | Walker integration and game-owned rules. Navigation computes paths from the collider map. |

The distinction matters for puzzles. Opening a shutter can uncover a view or alter a direct shadow. It will not recompute the baked light in the room. For a switch, author a dark room with a live light slot or bake two full lighting states and use the renderer's transition API. Choose the latter when the bounce light is part of the effect.

## 3. First playable build

Start with a short gameplay contract. A useful one for Relay is “The player finds a signal, rings three chimes in order, and returns to the start. The next target is always readable. A repeated action cannot increment the score.” Each sentence gives the agent a test.

| Milestone | Produce | Check before continuing |
| --- | --- | --- |
| One room | Ground, four boundaries, an opening, one light, one obstacle, one target | Feet rest on the ground, walls stop the player, target is reachable |
| One action | Key and touch button sharing one action, feedback, visible objective | Works once, rejects out-of-range and hidden targets |
| A complete loop | Intro, active play, win or loss, reset | Complete twice without reloading. Actor count stays stable. |
| Art and atmosphere | Material scale, supports, window shadows, dust, water, weather | Check close, far, grazing, night and reduced views |
| Delivery | Built site, instructions, automated rules and a recorded playtest result | A clean copy installs and a player can finish using the intended input device |

For larger projects keep a thin `main.ts`. Separate a deterministic rules module, a scene adapter that owns actors and hit tests, a HUD adapter and a save adapter. Model a level as a collection of named spawn points, interactions and exits. Test rules with event sequences before introducing animations. [Relay](relay.md) demonstrates three files that can be copied into an extracted starter.

**Changing the camera.** For an overhead or fixed-camera puzzle, keep `TeaRuntime` and use `r.camera.position.set(...)` and `r.camera.lookAt(...)` from your own controller. Calling `player.camera` later in the same frame will overwrite it. For non-walking games you can omit `Walker` and `ExplorerInput`. Keep a single owner of the view and a single render loop.

**Changing the genre.** This SDK includes a walking controller for fixed solid boxes, actor transforms and route planning. It does not expose a general rigid-body solver, skeletal animation system, network synchronization or a built-in glTF scene importer. Plan a game-specific integration if these are requirements. For custom Three.js shaders choose `backend: 'webgl2'` during startup. A raw Three.js object added without the engine's material, visibility and pass integration will not automatically receive TeaEngine lighting or participate in picking.

## 4. Build a world

### Sketch the route before detailing

Draw a top-down plan in metres. Mark the entrance, landmarks, floors, doors, stairs, objective centers and return route. Record a few camera poses that will survive art revisions. The conventions below apply across authoring, collision, picking and navigation.

| Quantity | Convention | Frequent mistake |
| --- | --- | --- |
| Position | Right-handed `[x, y, z]` in metres, Y up. Facing −Z at yaw 0, +X is right. | Importing centimetres or treating Z as height |
| Orientation | Radians. A saved `Pose` uses `{x,y,z,pitch,yaw}`. Inspector poses use `[x,y,z,pitch,yaw]`. | Swapping pitch and yaw. `world.at` takes yaw first. |
| Walker | Feet at Y. Eye height is about 1.63 m. Radius 0.255 m, body height 1.77 m, step height 0.235 m. | Adding the eye offset twice or spawning inside a slab |
| Box and collider | Center and full dimensions | Using half sizes or putting the slab center at walking height |
| Zone, portal or volume | `[minX,minY,minZ,maxX,maxY,maxZ]` in world coordinates | Treating a region as a solid or assuming `world.at` transforms `zone` |
| Surface | Counterclockwise when viewed from the lit side. `front` faces +Z, `floor` faces +Y. | Reversing the panel edges and lighting its underside |

A starting doorway of 1.2 × 2.2 m gives room to approach at an angle. A 0.18 m stair rise and 0.3 m run fit this walker. These are design examples. Test the final collision route, especially turns, low beams and paired doors. The controller handles walking, sliding, falling and stepping. Jumping, climbing, swimming and moving platforms need explicit game code.

### A doorway with a real opening

The following fragments use the existing `world`, `stone` and `assets` variables from Sun Court. Place the wall across an unused part of a room before packing. Adjust the probe grid and route if you change the room dimensions.

```ts
// Eight metres wide, four high. A 1.4 × 2.4 m central opening.
for (const side of [-1, 1]) {
  world.box(stone, [side * 2.35, 2, 0], [3.3, 4, 0.24], true)
}
world.box(stone, [0, 3.2, 0], [1.4, 1.6, 0.24], true)
world.zone('threshold', [-0.7, 0, -0.5, 0.7, 2.4, 0.5])
```

The side boxes end at ±0.7. The lintel begins at Y = 2.4. The final `true` adds a collider for each part. A single invisible box across the whole wall would also cover the opening. When cutting a door into an existing wall, replace that wall and its old collider. Adding a door mesh over a continuous wall leaves the passage blocked.

A `floor` is a visual plane. For a walking surface at Y = 0 pair `world.floor(tile, [0,0,0], 12,16)` with `world.collider([0,-0.1,0], [12,0.2,16])`. Ground under a pool must match the basin and stairs, with gaps where the player can descend. `world.at` transforms any emitted colliders. Rotated horizontal footprints are supported. Pitched boxes use conservative upright bounds, so stepped colliders work better than a long tilted slab for stairs.

### Static, movable and interactive

- Put walls, skylights, floors, trim, stairs and fixed furniture in the static world. Reuse helpers in nested `world.at` frames. Derive a prop's placement from its support height and thickness. Check it from the side and below.
- Author moving parts with `world.model('dial', () => { ... })`, once per unique model. The origin becomes the pivot. For a hinged door, offset the panel by half its width inside the model, then place the actor at the hinge. Use a unique simple name. Nest runtime actors when necessary. Template declarations cannot nest or emit colliders.
- Define a `zone` for a logical target, spawn or chapter boundary. The runtime exposes region records. It does not dispatch enter or leave events. Track previous membership and emit on edges. For a level with two floors, include Y in that test.
- Pick collision deliberately. A small visual latch usually needs no separate blocker. Large cabinets should block walking. Transparent glass can have a collider. Decide whether it should also block game-specific interaction rays.
- When a door unlocks, the visual animation alone leaves static collision unchanged. For occasional permanent changes, derive a new list from the original colliders, build a new `CollisionMap`, replace the walker using the prior pose and reconnect callbacks. Rebuild any route planner that should consider the new passage. Keep moving obstacles in a dedicated gameplay system if they change every frame.

### Materials at working scale

Use different texture names for different sources. All worlds share `public/textures` by default. Names accept letters, digits, hyphens and underscores and must start with a letter or digit. The suffixes `-sm` and `-n` are reserved. Keep input art in a source directory outside `public`.

```ts
// In the Node authoring script. Provide the two local images yourself.
const concrete = await assets.add('quarry-concrete', 'art/concrete.png', {
  size: [2.4, 2.4],
  height: 'art/concrete-height.png',
  strength: 1.4,
  properties: { rough: 0.82, metal: 0, density: 8, fx: FX.wall }
})
```

1. Set `size` to the real-world span of a full texture repeat. Set `rect` in the material properties for a one-off atlas image, using `[u, v, width, height]` in normalized coordinates. A sign should retain readable proportions.
2. Use color art free of painted directional shadows for surfaces that will see several sun angles. Use `height: true` for a quick luminance estimate. Supply actual height or normal data for materials where color varies independently of relief. Inspect the normals under grazing light.
3. Set `rough` and `metal` for the physical surface. Use tint for inexpensive variations of a shared layer. Compare the albedo view against the final image before raising light energy. `Materials.add` estimates the linear reflectance used by the baker. Override `albedo` deliberately when that estimate is misleading.
4. Start large lightmapped rectangles around 6–12 texels per metre. Thin trim, irregular meshes and movable actors can rely on probes. Doubling a wall's density roughly quadruples its lightmap area. Reserve high densities for visible shadow and bounce gradients.
5. Call `await assets.weather()` once before packing to create shared surface noise. Keep `await pack(world, id, assets.library)` last. The library snapshots its lists when read. Await all material generation before handing it to the packer.

For live adjustment set `properties.finish.name` on an authored material and use `r.finishes.set(name, patch)` in the game. Try `?materials` in the inspector and see [Surfaces and light](finishes.md) for wetness, metal, glass and ORM maps.

For glass, cut an opening and put a `Kind.glass`, `FX.pane` surface in it with `trace: false`. For foliage use a cutout texture, `Kind.cutout` and `FX.leaf` or wind-responsive `FX.canopy`. Check exposure from both sides outdoors. For emissive indicators use `FX.glow` and add any actual light source separately.

### Paint and mounted signs

For graffiti, author a flat atlas print just in front of the receiver. Give it zero density, `Kind.decal` and `trace: false`. Run `fitDecals` after emitting the wall, tiles and trim. Select prints by a dedicated layer. Limit the receiver to the intended wall materials so pipes or neighboring door frames cannot steal fragments. Check returned coverage and inspect both sides of the doorway. A mark with no support causes the projection to fail.

For raised framed art, keep a separate light chart on the backing and use `printLift` to seat a non-casting rectangular print inside its surround. Check the packed mesh at maximum sight distance with idle movement. In Stillwater a two-millimetre separation shrank to about 1.3 mm after compression and the wall flashed through the lit mural across the hall. A 34 mm lift fits that specific frame. Use the actual depth of your own frame. Keep posters and paint against their surfaces.

## 5. Light the world

### Set up one view before adding more skies

1. Choose a representative view with a bright opening, shadowed floor, a vertical surface and one important object. Define named poses in `lab.ts` and recall them in `lab.html`. Preview direct sun and indirect lighting separately.
2. Point `sun.direction` **toward** the source. A positive Y component lights upward surfaces. `sun.energy` drives direct sunlight, `sun.sky` illuminates the baked environment, `skyColor` affects the visible sky. A blue sky background alone cannot brighten a dark bake.
3. Fit the shadow rectangle to both blockers and receivers. Include the roof and exterior trees that cast through windows. A needlessly wide rectangle reduces shadow detail at the same map resolution.
4. Enclose reachable floors, camera heights, prop travel and weather areas in the probe grid. Its last sample on an axis is `origin + spacing × (size − 1)`. For a 20 m span at 0.5 m spacing, use at least 41 samples on that axis, then allow for margin. Inspect corners and the two sides of thin walls for leaks.
5. Compare a moving actor with the floor beneath it. If only the actor looks wrong, inspect probes. If a static wall has a coarse light gradient, inspect chart density. If a placed object floats visually, confirm physical contact before turning up occlusion.
6. Turn on optional effects one at a time. Tune exposure and bloom after the scene has a useful light range. Export the inspector's look JSON and import it into both the lab and the game. It stores rendering controls. Time, weather and the player's location belong in game state.

### Which light should I use?

| Desired effect | Implementation | Consequence |
| --- | --- | --- |
| Light through a skylight | Cut a real opening. Fit the sun and bake. | The sun casts real-time shadows while bounce lighting follows the bake. |
| Warm light over a night mural | Put a static lamp in the night lighting state and place a bulb with `FX.lamp`. | Baked lamps contribute diffuse light and shadows. The visible lamp material follows the state's lamp weight. |
| A puzzle indicator that switches instantly | Use a glowing mesh and reserve an index for `r.setLight(index, light)`. Clear with `null`. | Runtime slots are unshadowed and shared with authored `lights`. Keep their ranges local to avoid bleeding through walls. |
| Player flashlight | Set `r.flash` to 1 or 0. | The camera supplies position and direction. It has a dedicated shadow pass. |
| Sky changing during play | Start with one bake, then add named states for different bounce and lamp patterns. | Interpolation is smooth. More states increase storage and memory. |

### Clock and weather recipe

The following code can go after creation of `r` and before starting a new game. One existing bake is enough. An adventure with fixed lighting can omit the calls entirely.

```ts
r.environment.weather.lightning = !matchMedia('(prefers-reduced-motion: reduce)').matches
await r.setTime(16.5)
await r.setDayCycle(300)
await r.setWeather('cloudy', 0)
```

This starts at 16:30 with a full day every five simulation minutes. Later, on a chapter event, invoke `await r.setWeather('rain', 6)` once. Supported presets are `clear`, `cloudy`, `rain` and `thunderstorm`. A gradual return to clear lets surfaces dry. An instant change such as `await r.setWeather('clear', 0)` settles the moisture immediately.

**Timing matters.** A fulfilled command means the required data is ready and the request was accepted. The fade advances on later renders. An older superseded request may return `false`. Handle loading failures. Observe `r.environment.weather.transitioning` and `r.environment.clock.transitioning` if completion matters. A manually selected time stops the automatic day. Use `setDayCycle(0)` to hold it. No simulation advances while the runtime is stopped.

**Multiple bakes.** Define the additional environments in `skies` next to the primary sun. Reserve `default` for the primary state. Alternate IDs start with a lowercase letter followed by lowercase letters, digits, underscores or hyphens. To control timing, add at least two `dayCycle` keys in strictly increasing decimal hours from 0 inclusive to 24 exclusive. A key references a sky and may override direction, direct and ambient multipliers or the night weight. The last key wraps to the first. Keep key 24 out of the list. An optional `overcast` names a diffuse bake with zero direct energy. See the reference's two-sky example for the complete settings.

**Loading strategy.** Start on one authored sky for a lightweight opening. If the first action immediately moves time, consider `await r.environment.prepare()` during the loading screen. A dynamic timeline packs irradiance and probes for all skies. Rain also needs the static shelter data. Test your largest timeline on the lowest-memory target. A precise chapter deadline belongs in the rules module. Clock hour wraps at midnight and a user may seek past a trigger.

### Water, air and visibility

The [water guide](water.md) walks through a working Sun Court puddle, pools, boat contacts, surf, waterfalls and suspended water. The **Interactive water** section of the engine reference lists the options and limits. For [cloth](cloth.md), register the player and any moving contacts once. Update their poses in `app.before`. The renderer handles both simulations in the draw loop.

For moving water, build the bottom and sides, leave the waterline open and create a surface with `r.water.add({ center: [0, 0, 0], size: [10, 12], depth: 0.4 })` after loading. Match the mirror to the waterline. Use `contains` to shape a puddle or exclude a pillar. The renderer steps the grid and applies exposed rain. Keep player movement, collision and swimming rules in the game. For a beach, use an ocean with a `seabed(x,z)` function that matches the sand mesh and walking colliders. Try the seven Tidewater scenes at `/water.html`. In Drift, enter the suspended water with **V**, then dive with **F** and check the view through both surfaces.

For a boat, sample `heightAt(x,z)` at several hull points for pitch and roll. Call `push(point,velocity,normal,radius,dt)` on each side of the bow to raise a wave where the hull meets the water. Use a submerged world point, its horizontal velocity in metres per second and an outward XZ normal. Call `wake(x,z,vx,vz,width,dt)` at the stern for propeller wash.

- **Reflections.** Put horizontal shiny receivers at heights in `mirrors`. Use a positive `wet` and `FX.floor` for intermittent water, `FX.pool` for pool surfaces or `FX.water` for continuous water. Match heights precisely. Place room capture positions within their bounding volumes, away from walls. Check both ends of a hallway and a grazing view through a doorway. Call `r.water.disturb([x,y,z])` at foot level for steps and `r.water.clear()` on reset.
- **Shelter.** Static opaque roofs and glass block the top-down rain field. Openings must exist in the mesh. Actor templates, cutouts and decals do not create roofs. Sample `r.environment.shelter?.exposure(x,y,z)` at head height. The field can be absent until precipitation is requested. It cannot represent a moving umbrella or sideways wind through a window.
- **Dust.** Add interior bounds in `dustVolumes` for denser motes. Inspect with a backlit view or flashlight. The renderer reduces the count on Compact. `r.look.dust = 0` is useful when isolating a temporal artifact.
- **Visibility.** Begin with shared geometry. For several large rooms, assign a unique bit per space, e.g. 1, 2 and 4. Define world-space bounds and a portal box for each visible connection including windows and high openings. Wrap room geometry in `world.space(mask, fn)`. A shared wall can use `1 | 2`. Zero is shared globally. Culling never creates a blocker for collision or sunlight. Test views across boundaries and through mirrors.
- **Detail.** Group small optional pieces in `world.lod(detail, fn)`. Larger positive values disappear sooner. Keep critical supports and silhouettes at detail zero. `keepShape: true` protects triangles in a reduced mesh. It does not prevent an entire distance-culled group from disappearing.

### Current ceilings

| Resource | Engine bound | Practical use |
| --- | --- | --- |
| Local lights | 8 slots, indices 0–7 | Document ownership of each slot. |
| Baked lamps | 64 per lighting state | Reserve them for stationary emitters. |
| Planar heights and room captures | 2 heights, 3 boxes | Each active capture adds rendering work. |
| Dust regions | 8 | Group neighboring indoor areas. |
| Chart atlas | Up to 4096 × 4096 for one bake | Leave room for the packed timeline on target hardware. |
| Probe grid | 256 × 42 × 256 maximum by axis | Each probe stores six directions. The combined texture must fit the device. |
| Material layers | 256 color, 128 relief | These are compiler maxima. GPU memory may run out earlier. |
| Contact radius | Greater than 0 and at most 4 m when enabled | Start near 0.3 m. Omit for a cheaper first pass. |


## 6. Cook and bake

**Cooking** serializes the authored world and generates native solver inputs. **Baking** computes lighting from those inputs. **Building** bundles browser code and copies the files already in `public`. In the starter, `npm run build` can succeed even when a room was edited but never cooked.

### Starter commands

| Command | When to run | Output |
| --- | --- | --- |
| `npm run dev` | Iterate on code, rules and UI | Development server |
| `npm run check` | Check public types and your entries | TypeScript diagnostics |
| `npx tsx level.ts` | Cook with the starter's Node entry | Textures, mesh, metadata, rain field, solver inputs |
| `npm run quick` | Fast visual drafts | Cook and bake with 6 samples, 2 bounces by default |
| `npm run relight` | Normal starter lighting | Cook and bake with 96 samples, 4 bounces by default |
| `npx tea-bake sun-court --sky=default` | Update one state after cooking | Matching map, probe pair and manifest |
| `npx tea-bake sun-court --contacts` | Refresh contact occlusion after cooking | Both contact sizes, only when `contactRadius` is enabled |
| `npm run build` and `npm run preview` | Test the static release from a local origin | `dist/` and a preview server |

Replace `sun-court` in standalone CLI commands with your world ID. Work from the game's root. The C++ solver input must match the generated world. A freshly extracted starter has a runnable `public` but needs a cook before running individual native passes. Stop and diagnose a failed cook before running a bake.

### What changed?

| Edited data | Required action |
| --- | --- |
| Rules, save behavior, live actor transforms, camera, HUD or look JSON | Reload game code. Rebuild the site for delivery. |
| Region, collider, display fog, shadow fit or runtime light list in `level.ts` | Cook. Reuse lighting only if the corresponding signatures are unchanged. Reload the page. |
| New movable model or changed model geometry | Cook mesh and templates. Check contact signature because vertex order can change. |
| Material texture, repeat size, atlas or relief | Regenerate material outputs and cook. A change to average reflectance on traced surfaces can change the transport signature. |
| New wall, moved opening, chart density, traced albedo, probe spacing or mirror-floor geometry | Cook and rebake all affected states. Include contacts if enabled. |
| New sky, changed sun or baked lamps | Cook and bake the changed sky or run a normal relight. Verify all timeline keys still reference available states. |
| Day key timing with unchanged source lighting | Cook to write the timeline. Check the existing lighting signatures. |
| Only the play session's hour, day length or forecast | Use the renderer methods at runtime. |

The safe general path after world edits is `npm run relight` in the starter. For a costlier project compare `world.json`'s `transport` and `skyTransports[id]` with `lighting.json` or `lighting-<id>.json`. Each lighting manifest's `transport` must match its state. The contact signature is separate. A `--sky` bake skips contacts. A full bake refreshes enabled contacts and every sky. Never edit checksums or copy one sky's manifest over another to bypass a mismatch.

### Protect finished bakes

Draft and final passes target the same filenames. Back up or version the last good generated set before experimenting. The starter defaults are useful for iteration. They are below Stillwater's 1,024 samples and five bounces. Choose final quality by inspecting dark corners, small openings and repeated views. More samples help noise. They do not repair an incorrect shadow direction or a missing roof.

The native command reads `SAMPLES`, `BOUNCES` and `THREADS` from the environment, including during `--quick` runs. An example in a fresh PowerShell session, with local values cleared afterward, is below.

```powershell
$env:SAMPLES = '256'
$env:BOUNCES = '5'
$env:THREADS = '8'
try {
  npm run relight
} finally {
  Remove-Item Env:SAMPLES, Env:BOUNCES, Env:THREADS
}
```

On a POSIX shell, `SAMPLES=256 BOUNCES=5 THREADS=8 npm run relight` applies the values to that command. Store the chosen settings alongside release notes. The native tool accepts 1–65,536 samples, 0–16 bounces and 1–128 threads. Those limits describe accepted inputs. Budget time and memory for the actual machine.

### Multiple levels

Use a shared set of material definitions or unique texture basenames across worlds. Run each world's authoring entry and bake each ID. Keep the matching output directories together. A simple transition saves the outgoing game state, stops the app, tears down handlers and owned resources, and creates the next runtime on a fresh canvas. Start it with the destination pose. Cover the switch with an explicit loading state. Loading two full levels at once can exceed mobile memory.

## 7. Run the game

Use the engine reference for the minimal browser entry. The fragments here assume an existing `app` from `TeaRuntime.create`, `r = app.renderer`, `input`, `player` and `map`. Merge the logic into the existing callbacks. Assigning `app.before`, `input.onAction` or `weather.onThunder` a second time replaces the first handler.

### One frame

| Stage | Owner | Work |
| --- | --- | --- |
| Input events | Game | Queue one-shot requests. Use continuous input for held movement. |
| `app.before(time, dt)` | Game | Sample once, look, move, set camera, resolve actions, animate visible state, update audio. |
| Draw | Runtime | Advance environment, render scene and post-process. |
| `app.after(time, dt)` | Game | Read finished statistics, update the clock display or copy the live canvas when needed. |

Time and `dt` are simulation seconds. The runtime clamps `dt` to 0.001–0.12 s. `app.timestamp` uses milliseconds from the browser. The walker performs fixed 120 Hz collision ticks internally. Call `player.update(dt, cmd)` once per frame. Multiply your own per-second animation speeds by `dt`. Pointer deltas from `input.sample(dt)` are already accumulated angles, so pass them directly to `player.look`. The sample consumes the deltas.

**Avoid concurrent updates.** The callbacks are synchronous and the renderer doesn't await an async handler. Fire an async action once, guard it with a pending flag, catch failures, and discard stale results after a reset or level change. A save, photograph or sky change requested every render frame can saturate the browser.

### Input and pause

- Put `touch-action: none` on the gameplay surface and interaction buttons. The stick container needs a first child for the knob. Use the starter's markup and safe-area margins. Allow HUD decorations to ignore pointer events and restore pointer events on controls.
- `input.resume(false)` supports mouse dragging and touch. Request `input.resume(true)` from a direct gesture if the game benefits from pointer lock. Keep drag controls usable when permission is denied. Set `captureTab = false` if the HUD needs regular Tab navigation.
- Share an action through `input.bind(button, 'KeyE')` and `input.onAction`. The callback receives physical key codes. Avoid a second click handler for that same action. Set a pending flag and consume it once after movement.
- On interruption clear pending actions. `onRelease` can be triggered by lost lock, blur or hiding the page. For an explicit pause, release input and present a regular DOM Resume button. Buttons registered through `input.bind` are inactive until input resumes.
- For a frozen pause call `app.stop()` and resume with `app.start()`. To keep the menu background animated, skip gameplay logic, release input and set `app.limit = 30`. The clock and weather still advance while rendering. Restore `app.limit = 0` for normal play. Pause or fade your audio separately.
- `app.onContext(lost)` reports context loss and restoration. Hold actions and show a recoverable status. The runtime invalidates graphics caches on restore. `app.onError` receives frame failures after the loop stops. Handle creation failures separately because the runtime may not yet exist.

### Interactions and sightlines

Use a proximity trigger for a large station, an explicit action for a switch and a view ray for a small pickable object. Only grant the action after checking the relevant game state, range, floor and visibility. Rendered surfaces are distinct from the static collision data used by the line test.

The following helper uses Three.js directly. In a separate npm project declare `three` and its TypeScript declarations as direct dependencies if you import them. Match the SDK's installed versions. Call this helper after updating the camera, on a queued interaction.

```ts
import { Ray, Vector3 } from 'three'
import type { CollisionMap, TeaRenderer, V3 } from '@tea-engine/core'

const ray = new Ray()
const direction = new Vector3()
const from: V3 = [0, 0, 0]
const to: V3 = [0, 0, 0]

function aimedActor(r: TeaRenderer, map: CollisionMap, reach = 2.4) {
  r.camera.getWorldPosition(ray.origin)
  ray.direction.copy(r.camera.getWorldDirection(direction)).normalize()
  const hit = r.actors.pick(ray, reach)
  if (!hit) return
  ray.origin.toArray(from)
  hit.point.toArray(to)
  return map.clear(from, to, 0) ? hit.actor : undefined
}
```

`pick` intersects world-space actor bounds. A ray can hit the empty center of a ring or the corner of a rotated object's bounding box. For precision, follow this broad test with your own local-space shape test. Mark decorative actors `pickable = false`. Set `casts` and `reflected` only when the corresponding visibility is intended. Actor instances share mesh resources. Remove one with `r.actors.despawn(actor)`, which also removes its registered descendants. Do not dispose another instance's shared mesh data.

`map.clear(a, b)` ignores the last 0.1 m by default to allow targets on collidable surfaces. The helper uses zero for a free-standing target. An object embedded inside a solid pedestal or a continuous doorway collider can fail this check. Move the target point to a reachable face.

For pathfinding, construct `new Navigation(map, bounds)` from the same collision map. Use foot positions for `path(from, to)`. An empty array indicates failure. Set the destination beside a pedestal, clear of its collider. The default 0.295 m route radius is slightly larger than the 0.255 m player radius. A marginal gap can admit the player and reject the route. Replan on meaningful changes. The pathfinder supplies waypoints, leaving steering to the game.

### State, restart and saves

Use a small explicit state machine. Useful phases include loading, ready, playing, paused and complete. Keep an authoritative progress value and derive the HUD and actor appearance from it. Avoid using DOM text or mesh visibility as a save format.

1. Give each objective a stable ID. A save might contain `{ version: 1, level: 'quarry', completed: ['pump-a'], checkpoint: 'office' }`. Store a checkpoint ID that can be resolved against the current scene. Validate data before applying it and tolerate disabled storage.
2. On restart clear held controls and pending actions, reset rules, recreate or reposition actors, clear owned light slots, restore the intended forecast, and clear ripples. Use `player.place(start)` then `r.resetHistory()` for an abrupt camera cut. `r.invalidate()` also invalidates cached shadows and reflections. Avoid calling it every frame.
3. For level changes, invalidate pending async results. Remove your application listeners, cancel timers, release and dispose input, dispose owned photo archives, close game audio and call `app.dispose()`. In a framework or HMR integration, register this cleanup when mounting. Loading a new runtime for every retry is unnecessary.
4. Save only after accepted state changes or checkpoints. Keep player preferences separate from campaign progress. Define what a new game does with existing photographs and settings.

### Audio, lens and photographs

Create `SoundStage` in a keyboard or pointer gesture and resume its context there. Treat denied audio as recoverable. Use `player.onStep` for footfalls. Its arguments are the foot pose, running flag and landing flag. Query `r.water.wetness([x,y,z])` for a surface cue and disturb the same point. For storms use one `WeatherSound` for the session, update it using shelter exposure at head height, and forward `weather.onThunder` to `sound.thunder(strike, player.yaw)`. The event is already delayed by travel time. A second delay will detach the sound from the flash.

A useful accessibility baseline is `player.motion = 0` and `r.environment.weather.lightning = false` for reduced motion, with explicit controls to adjust either. Add a visible or textual change for any objective signaled primarily by sound.

For a photography mechanic set the camera FOV, call `r.camera.updateProjectionMatrix()`, then `r.optics.matchCamera(r.camera)`. Aperture zero disables depth of field. A positive focus distance is in metres. Zero enables center metering. Lock after the reading settles. A reset of camera history clears the held reading.

Use a game-specific `PhotoArchive` name and await `open()` once. On a shutter event, await `photograph(r, id)` then `archive.put(shot)`. Serialize captures. A supersampled still renders several frames with time fixed and excludes HTML overlays. The live-canvas alternative belongs in `after`. Check `archive.persistent` after opening and saving. When storage is unavailable, surface the session-only status and offer export. Dispose the archive to revoke preview URLs.

## 8. Diagnose a scene

### Inspector routine

Open `lab.html` with the same project and level. The inspector renders a separate preview. Give it a `setup` callback for movable props that matter to the composition. Store viewpoints for the spawn, longest sightline, worst reflective surface, darkest interior, brightest exterior and any transition between rooms.

1. Choose one view with time held. Compare final color against albedo, normal and roughness. If the underlying map is wrong, fixing exposure cannot restore it.
2. Check sun, shadow and indirect passes. Look for an uncovered part of the shadow rectangle, a missing caster or a bad probe sample. Use the AO pass when the scene looks detached from the floor.
3. Inspect specular, atmosphere and depth. Move the camera across the seam between a bright exterior and a dark interior. Compare a wet surface and a dry one.
4. Switch between a held sky, moving time, rain and night as appropriate. Wait for eye adaptation before comparing frames. Use **B** for comparison, **T** for look controls and **O** for the original. Apply the exported preset in both scenes.
5. Repeat in gameplay. Check actual actor movement, the player's eye height, mobile controls and object visibility. Preview-only changes do not update your level code.

### Symptom to cause

| Symptom | First check | Practical fix |
| --- | --- | --- |
| WebGPU unavailable | Check HTTPS or localhost, adapter selection and device limits. | Use `backend: 'auto'` and log `r.backend` and `r.output`. A forced WebGPU request is strict. |
| `WebGL 2 is unavailable` | Graphics context creation, device support, hardware acceleration | Give a useful startup error. The encoded HDR fallback still requires WebGL 2. |
| Cannot resolve Node built-ins, Sharp or filesystem modules in Vite | Browser import graph | Move authoring and packing imports into Node files. Share IDs or types separately. |
| `Failed to load`, unexpected JSON, or a white screen after hosting | Requested URL, response code, content type and first bytes | Match world ID, build base and file case. Check for an HTML fallback page served as an asset. |
| `Lighting is out of date` or mismatched dimensions | Level, sky and contact signatures | Re-cook and bake the affected states, then publish the whole set together. Check the browser cache and active service worker. |
| Bake cannot find `.scene` | Current working directory and world ID | Run the Node authoring script first from the project root. Confirm `.work/<id>.scene` exists. |
| Lightmap overflow | Number and density of charted panels | Turn low-value detail into probe-lit surfaces. Reduce density or split the world. |
| Floating poster or paint across a doorway | Receiver plane, trim, clipped UVs, actual support | Fit the print after all walls exist. Check coverage around cutouts. |
| Far artwork shimmers while standing still | Nearly coincident faces and quantized separation | Compare multiple frames with breathing enabled. Separate the mounted panel from its backing and inspect the frame from the side. |
| Invisible wall or actor you can walk through | Collision list vs visual model | Draw or inspect the boxes. Split blockers at openings. Build collision for props that should stop the player. |
| Object disappears only far away or in reflections | LOD range, template flags, reduced mesh and portal visibility | Keep structural parts out of optional detail groups. Mark thin support faces with `keepShape`. Check the reflection path through doorways. |
| White puddles at a particular angle | Receiver height, capture box, visibility and reflected sky | Verify matching horizontal planes. Check both direct and reflected sightlines. Inspect specular and depth before adjusting wetness. |
| Vegetation appears luminous | Albedo, material effect, sun, normals and exposure | Check for accidental glow, excessive tint or over-bright transmitted light. Compare in shade and direct sun. |
| Rain indoors or no outside rain | Shelter file, grid extent, static roof mesh and current forecast | Cook the shelter again. Confirm the point's height and XZ coverage. Compare outdoors with a roofed position. |
| Clock stuck or always restarting | Which callback issues `setTime` or `setDayCycle` | Send a request on a state change. Let the renderer advance it. Check for a stopped runtime or failed asset request. |
| Dark or missing HUD in a photograph | Capture source | Stills contain the 3D view only. Compose HTML overlays separately if required. |
| Controls fail after a pause or repeat twice | Input activation, duplicate listeners, hidden overlays | Resume input from the UI, bind each control once and dispose replaced instances. |

### Measure on the target

Start with `quality: 'auto'`. Test fixed `'compact'`, `'balanced'`, `'high'` or `'ultra'` through `app.choose(tier)` to compare like-for-like. At creation, `small: true` selects the lower-resolution library and `compat: true` exercises encoded color. Changing quality alone does not reload the library.

| Tier | Nominal pixel budget | Sun map side | Relative planar reflection scale |
| --- | ---: | ---: | ---: |
| Compact | 700,000 | 2,048 | 0.36 |
| Balanced | 1,560,000 | 3,072 | 0.46 |
| High | 3,000,000 | 4,096 | 0.55 |
| Ultra | 8,294,400 | 6,144 | 0.70 |

These are profile parameters, not guaranteed frame rates. Actual resolution depends on viewport, device pixel ratio, hardware and the automatic governor. A 60 Hz target allows roughly 16.7 ms per frame. A 30 Hz target allows 33.3 ms. Measure frame intervals and tail latency alongside the resolution and tier.

To sample after warmup, integrate the following into the existing `after` logic. It pairs each interval with the preceding frame. Stop or reset the sample when changing scenes or resuming from the background.

```ts
import { FrameMeter } from '@tea-engine/core'

const meter = new FrameMeter()
let lastStamp = 0
let previous = r.stats
let done = false
function recordFrame() {
  if (done) return
  if (lastStamp) meter.add(app.timestamp - lastStamp, previous)
  previous = r.stats
  lastStamp = app.timestamp
  if (meter.count >= 300) {
    console.table(meter.finish())
    done = true
  }
}
```

Call `recordFrame()` once in `app.after`. For comparable measurements remove menu frame caps, keep the same viewpoint and record resolution, tier, browser, GPU, weather, sample count, FPS and p95 interval. Compare a stationary view, walking, a moving sky with rain and the busiest reflective room. Record initial load separately from steady play.

- If frame time improves with resolution, compare atmosphere, screen effects and reflective area. Test with depth of field off during walking.
- If the GPU is idle, check excessive DOM updates, per-frame allocations, route searches, duplicate runtimes or actors and unnecessary scene scans. Preserve references to frequently used actors and reusable math objects.
- If memory grows across restarts, track `r.actors.count` and resource counts after warmup. Expect a first-use increase for dynamic skies and rain. Repeated cycles should settle.
- For mobile, test orientation changes, safe areas, a second simultaneous touch, background/resume, audio activation, warm-device performance and cleanup. An emulated viewport exercises layout. Physical-device testing measures memory and thermal behavior.

## 9. Ship and hand off

### Production sequence in the game folder

1. Reproduce the install from a clean copy with `npm ci`. Preserve `vendor/` and the lockfile. Run your own rules tests, e.g. `npx tsx --test relay.test.ts` if using Relay. The starter has no generic `npm test` script.
2. Check the generated assets against the authored level. If needed, run the chosen final bake. Inspect the lighting manifests for accidental draft settings. Keep the matching textures, meshes, all lighting states and enabled contact or shelter files.
3. Run `npm run build`. This runs TypeScript checks and Vite. Launch `npm run preview` to test `dist/`. Play from spawn through success, failure and restart. Load `lab.html` if providing the lab.
4. Serve the contents of `dist/` over HTTP or HTTPS. Keep the asset paths relative to the game's base URL. For a nested route use a trailing slash and verify every request in the production preview. Serve `.tea` as binary content. Do not manually label internally packed streams as HTTP-compressed. Check all texture sizes and additional skies even if the opening scene works.
5. Verify the destination host allows the required asset requests, including CORS if using a separate asset origin. If you add offline caching, version the assets and manifests as a set. Keep `third-party.txt` and any required art, font and sound credits. Exclude source art, private settings and temporary bake inputs from the web output.

The general-purpose starter builds a static site. Stillwater's offline installer, single HTML export, controls, photography journal, audio mix and specific URL options live in that game or its packaging scripts. Add only the features the new game calls for. TeaEngine itself does not parse game-specific URL flags.

### Release evidence

| Check | Evidence to keep |
| --- | --- |
| Fresh install | Node version, SDK tarball name, command results, world ID and lighting sample count |
| Game loop | Exact inputs to reach one success, one invalid interaction, reset and a second successful run |
| Level integrity | Spawn and checkpoint poses, clear blocked paths, supported props, nighttime and near/far views |
| Rendering | One fixed-tier sample and one mobile-oriented sample, with actual resolution and p95 interval |
| Recovery | Blur and resume, reset while an effect is active, unavailable storage or audio where applicable |
| Packaging | Built files, successful asset requests, correct subpath and credits, working inspector if shipped |

### Example task for a coding agent

> Build a new exploration puzzle in this extracted starter. Read AGENTS.md first. Keep the existing room for the first pass. Add a route where the player must ring the west chime, then the north, then the east and return to spawn. Support E and a touch button. Show the next action. Reject repeated presses, actions through walls and out-of-order attempts. Pressing R or tapping Restart must reset every light, actor and objective. Use the existing SDK. Verify a clean build and play through one failed attempt, success and a second run. Tell me the controls, files changed, tests run and any unverified device support.

The [Relay walkthrough](relay.md) implements this exercise. For a new setting, replace the objective, geometry and acceptance checks with the actual design. Include the intended target folder and whether the existing game should remain playable.

### Brief for the next coding agent

Copy this into the project instructions or a future task. Replace the brackets with actual project facts. Specify what can be changed and what should stay compatible.

```text
Project and SDK version       [folder, installed tarball]
Player goal and controls      [first action, objective, win or loss, reset, touch]
World contract                [world ID, coordinates, model and zone names, light slots]
Gameplay state                [module, events, save version, reset policy]
Lighting and weather          [bakes, timeline, effects, target presets]
Build and bake commands       [from this game folder, expected output]
Verification route            [spawn, actions, expected visible results]
Performance target            [device, resolution, quality, frame budget]
Known limits                  [what is incomplete or still untested]
```

When handing over an engine change, record which consumer needs the new SDK. Produce a new tarball in the engine source project, install it under a distinct filename in the game, commit or retain its matching lockfile, and test with a clean install. Rebuild cooked data when the format or authoring behavior changed. Updating the engine workspace never updates a separate vendored game automatically.
