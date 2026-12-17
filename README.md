<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/TeaEngine-dark.svg">
    <img alt="TeaEngine" src="assets/TeaEngine.svg" width="262">
  </picture>
</h1>

TeaEngine is a TypeScript game engine with native WebGPU rendering and a WebGL 2 fallback. Build a level in code, bake the indirect light on your development machine, then walk through it in a browser. Sunlight, shadows, fog, reflections, weather and moving objects update as you play.

**[Play Stillwater](https://iotacb.github.io/Stillwater/)** · **[Download the starter](https://github.com/iotacb/TeaEngine/releases/latest/download/TeaEngine-starter.zip)** · [Engine reference](docs/engine.md) · [Building a game](docs/gameplay.md) · [MIT](LICENSE)

![Meridian, the included gallery scene with a suspended globe and warm sunlight](docs/screenshots/meridian.webp)

*Meridian ships with this repository. Switch off bounce light, shadows or shafts individually to see how each changes the room.*

## Try the examples

Use Node.js 22.12 or newer, npm and a browser with WebGPU or WebGL 2. Run locally or use HTTPS for WebGPU. The example assets and lighting are ready to use.

```sh
git clone https://github.com/iotacb/TeaEngine.git
cd TeaEngine
npm ci
npm run dev
```

Open the address printed by Vite. Try `/water.html?materials#pool` to change the wet deck, chrome and glazing. In `/water.html?floats&materials#drift`, push the inflatable orca, crocodile and clear ring around the indoor pool. **N** changes the light, **T** toggles the floating toys in Drift, **M** opens material controls, **P** saves a [linear HDR photograph](docs/engine.md#export-a-linear-hdr-photograph) where supported and **H** hides the interface. Both variants leave the standard seven scenes available.

Compare `/water.html?webgpu&sdr#pool` with `/water.html?webgl#pool` on the same display. With no flags the runtime chooses a backend and display range automatically. See [WebGPU and HDR](docs/engine.md#webgpu-and-hdr) for the controls and compatibility details.

| Example | What to try | Source |
| --- | --- | --- |
| Meridian · `/` | Walk with WASD, drag to look, press **G** for bounce light, **T** for a one-minute day and **K** to cycle the weather. Touch controls are included. | [Level](examples/meridian/world.ts) · [Game loop](examples/meridian/main.ts) |
| Tidewater · `/water.html` | Press **1–7** for Ocean, Sea, Waterfall, Puddles, Pool, Shore and Drift. Try **Flow** at `/water.html#waterfall` or watch foam fade on the sand at `/water.html#shore`. Steer or wade with **WASD**, drag to look, click or tap to splash and press **R** to reset. On touchscreens use the left thumb to move and the right to look. | [Water guide](docs/water.md) · [Level](examples/water/level.ts) · [Stream](examples/water/stream.ts) · [Game loop](examples/water/main.ts) · [API](docs/engine.md#interactive-water) |
| Tidewater · `/water.html#drift` | **G** lifts or releases the water, **V** floats inside it and **F** dives. Press **C** to visit the curtains. Drag the fabric, walk through it or throw a ball with **E**. **N** switches between day and night. | [Bathhouse](examples/water/bathhouse.ts) · [Game loop](examples/water/drift.ts) · [Cloth guide](docs/cloth.md) |
| Foundry · `/foundry.html` | Walk around a working steam compressor. Press **1–3** to compare wet concrete, glazing and worn ceramic. Space spills water. Switch individual effects on and off. | [Rendering guide](docs/finishes.md) · [Workshop](examples/foundry/level.ts) · [Game loop](examples/foundry/main.ts) |
| First frame · `/minimal.html` | Watch a rotating globe through a day and night. Start here to learn the runtime. | [TypeScript](examples/minimal.ts) · [HTML](minimal.html) |
| Sun Court · [starter ZIP](https://github.com/iotacb/TeaEngine/releases/latest/download/TeaEngine-starter.zip) | Find three chimes. Open `/lab.html` in the starter to inspect lighting and save a look preset. | [Template](examples/starter/) · [Add a mission](docs/relay.md) |

For a larger game, **[Stillwater](https://iotacb.github.io/Stillwater/)** is a first-person photography walk through an abandoned bathhouse. Try [a full day in one minute](https://iotacb.github.io/Stillwater/?hour=12.5&cycle=60&weather=clear). Its [web build](https://github.com/iotacb/Stillwater) is hosted separately.

## Start a new game

Extract the **starter ZIP** into an empty folder and run `npm ci` followed by `npm run dev` there. It includes a locked copy of the SDK, a playable level, compiled assets, documentation and instructions for coding agents. Edit `main.ts` to change the rules. Edit `level.ts` and run `npm run quick` to preview a new bake. Use `npm run relight` for the full bake.

In an existing Vite project, download the **SDK tarball** from [Releases](https://github.com/iotacb/TeaEngine/releases). For a local 0.3.0 build, run `npm run engine` here and install the generated file with `npm install ./tea-engine-core-0.3.0.tgz` and add `tsx` as a development dependency. Follow [the room tutorial](docs/engine.md#1-author-a-level) to create the assets. The package is distributed through GitHub Releases.

### Render a scene

This example uses the included Meridian world, its `globe` model and a full-size canvas. The runtime loads the compiled scene before the first frame.

```ts
import { TeaRuntime } from '@tea-engine/core'

const canvas = document.querySelector('canvas')!
const app = await TeaRuntime.create(canvas, { world: 'meridian' })
const r = app.renderer
r.camera.position.set(1.66, 1.69, 6.25)
r.camera.lookAt(0, 2.38, 0)
const globe = r.actors.spawn('globe')
globe.position.set(0, 2.38, 0)
app.before = time => { globe.rotation.y = time * 0.4 }
app.start()
```

### Change the light and weather

```ts
await r.setDayCycle(60)       // One game day per real minute
await r.setWeather('rain', 4) // Blend to rain over four seconds
```

## What the engine supports

| System | Capabilities |
| --- | --- |
| World building | Procedural geometry, materials, texture generation, mesh packing, reduced geometry and authored collision |
| Materials | Scanned colour, normal, displacement and roughness maps, relief meshes, chipped ceramic and recessed joints |
| Indirect light | Offline C++17 multi-bounce diffuse solver, directional lightmaps, contact shading and probes for moving objects |
| Surface effects | On-screen reflection traces with planar and room fallbacks, flowing rain films, drainage and local steam with condensation |
| Camera | Exposure triangle, centre-weighted metering, adaptation, chromatic dispersion, sensor grain and cubic temporal reconstruction |
| Real-time rendering | WGSL and GLSL shading, wet films, brushed metal, refractive glass, hybrid reflections, HDR output, volumetric shafts, filtered shadows, exposure and bloom |
| Interactive water | Displaced surfaces, refraction above and below water, rising bubbles, moving caustics, suspended volumes, surf, bow waves, foam, masked puddles and volumetric waterfalls |
| Cloth | Pinned and pleated fabric, two-sided picking, wind, gravity, player capsules, actor boxes and custom moving contacts |
| Environment | Blended skies, adjustable day length, clear skies, clouds, rain, thunderstorms and shelter |
| Gameplay | First-person movement, keyboard, mouse and touch input, actors, browser audio and photography |
| Inspection | Render passes, side-by-side comparison and exportable look presets in the starter |

TeaEngine works best in spaces with fixed architecture and moving props. Three.js supplies cameras and scene objects. TeaEngine submits native WebGPU commands or uses Three.js for WebGL 2. The browser samples precomputed indirect light. Moving props cast dynamic shadows. Hybrid worlds on WebGPU can add a local screen-space bounce from moving surfaces. The distant indirect lighting stays baked. Meridian reuses one bake across the day. Author multiple skies to change the baked lighting through the cycle.

## Build and test the engine

| Command in this checkout | Result |
| --- | --- |
| `npm run build` | Type-check and build the four browser examples into `dist/` |
| `npm run engine` | Create the installable SDK under `release/` |
| `npm run starter` | Build the SDK, bake Sun Court and create `release/TeaEngine-starter.zip` and `release/SHA256SUMS.txt` for both downloads |
| `npm run relight` | Repack Meridian and replace its checked-in lighting |
| `npm run textures:water` | Regenerate both resolutions of the pool materials using the included Foundry scans. |
| `npm run relight:water` | Rebuild Tidewater's outdoor geometry and lighting. The included bake uses 256 samples and five bounces. |
| `npm run relight:drift` | Rebuild the bathhouse, its probes, daylight and night lighting. The included bake uses 384 samples and five bounces. |
| `npm run relight:foundry` | Rebuild the workshop. The first run downloads three CC0 material sets from Poly Haven. |
| `npm run test:native` | Compile the solver and run unit and light transport tests |
| `npm run test:webgpu` | After building, require a WebGPU adapter and check the pool against WebGL 2, test recovery, output range, material editing, mipmaps, projected light and actor motion. |
| `npm run verify` | Run native tests, build, exercise the examples and test the extracted starter and guide code in Chromium. Includes WebGPU checks when an adapter is available. |

Building new lighting requires a C++17 toolchain. Install Visual Studio Build Tools with C++ on Windows, or provide `c++` or `CXX` for a GCC-compatible compiler. For browser tests, run `npx playwright install chromium` or set `CHROME_PATH`. Players only need a browser.

## Documentation

- [Game development playbook](docs/gameplay.md) covers project structure, objectives, assets, controls, performance and deployment.
- [Engine reference](docs/engine.md) walks through an authored room, the compiler, renderer, inspector and APIs.
- [Working on the renderer](docs/renderer.md) explains the WebGPU and WebGL 2 frame graph, shader builds and graphics tests.
- [Surfaces and light](docs/finishes.md) covers scanned maps, material controls, reflections, moisture and the camera.
- [Interactive water](docs/water.md) adds a puddle to Sun Court and covers pools, diving, suspended water, waterfalls, boat wakes and breaking waves.
- [Interactive cloth](docs/cloth.md) covers hanging a curtain, moving collisions, grabbing a fold and resetting the cloth. Run `npm run starter` for a ZIP with both guides and the matching SDK.
- [Relay](docs/relay.md) adds a mission, a reset and automated tests to the starter.
- [Agent guide](AGENTS.md) maps changes to source files and verification commands.

## License

TeaEngine and its included examples use the [MIT license](LICENSE). See [third-party notices](public/third-party.txt) for bundled libraries and fonts. Stillwater's game content is distributed separately and is outside this license.
