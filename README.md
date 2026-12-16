<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/TeaEngine-dark.svg">
    <img alt="TeaEngine" src="assets/TeaEngine.svg" width="262">
  </picture>
</h1>

TeaEngine is a TypeScript game engine for WebGL 2. Build a level in code, bake the indirect light on your development machine, then walk through it in a browser. Sunlight, shadows, fog, reflections, weather and moving objects update as you play.

**[Play Stillwater](https://iotacb.github.io/Stillwater/)** · **[Download the starter](https://github.com/iotacb/TeaEngine/releases/latest/download/TeaEngine-starter.zip)** · [Engine reference](docs/engine.md) · [Building a game](docs/gameplay.md) · [MIT](LICENSE)

![Meridian, the included gallery scene with a suspended globe and warm sunlight](docs/screenshots/meridian.webp)

*Meridian ships with this repository. Switch off bounce light, shadows or shafts individually to see how each changes the room.*

## Try the examples

Use Node.js 22.12 or newer, npm and a browser with WebGL 2. The example assets and lighting are ready to use.

```sh
git clone https://github.com/iotacb/TeaEngine.git
cd TeaEngine
npm ci
npm run dev
```

Open the address printed by Vite.

| Example | What to try | Source |
| --- | --- | --- |
| Meridian · `/` | Walk with WASD, drag to look, press **G** for bounce light, **T** for a one-minute day and **K** to cycle the weather. Touch controls are included. | [Level](examples/meridian/world.ts) · [Game loop](examples/meridian/main.ts) |
| Tidewater · `/water.html` | Press **1–6** to switch between Ocean, Sea, Waterfall, Puddles, Pool and Shore. Try **Flow** at `/water.html#waterfall` or watch foam fade on the sand at `/water.html#shore`. Steer or wade with **WASD**, drag to look, click or tap to splash and press **R** to reset. On touchscreens use the left thumb to move and the right to look. | [Water guide](docs/water.md) · [Level](examples/water/level.ts) · [Stream](examples/water/stream.ts) · [Game loop](examples/water/main.ts) · [API](docs/engine.md#interactive-water) |
| Foundry · `/foundry.html` | Walk around a working steam compressor. Press **1–3** to compare wet concrete, glazing and worn ceramic. Space spills water. Switch individual effects on and off. | [Rendering guide](docs/finishes.md) · [Workshop](examples/foundry/level.ts) · [Game loop](examples/foundry/main.ts) |
| First frame · `/minimal.html` | Watch a rotating globe through a day and night. Start here to learn the runtime. | [TypeScript](examples/minimal.ts) · [HTML](minimal.html) |
| Sun Court · [starter ZIP](https://github.com/iotacb/TeaEngine/releases/latest/download/TeaEngine-starter.zip) | Find three chimes. Open `/lab.html` in the starter to inspect lighting and save a look preset. | [Template](examples/starter/) · [Add a mission](docs/relay.md) |

For a larger game, **[Stillwater](https://iotacb.github.io/Stillwater/)** is a first-person photography walk through an abandoned bathhouse. Try [a full day in one minute](https://iotacb.github.io/Stillwater/?hour=12.5&cycle=60&weather=clear). Its [web build](https://github.com/iotacb/Stillwater) is hosted separately.

## Start a new game

Extract the **starter ZIP** into an empty folder and run `npm ci` followed by `npm run dev` there. It includes a locked copy of the SDK, a playable level, compiled assets, documentation and instructions for coding agents. Edit `main.ts` to change the rules. Edit `level.ts` and run `npm run quick` to preview a new bake. Use `npm run relight` for the full bake.

In an existing Vite project, download the **SDK tarball** from [Releases](https://github.com/iotacb/TeaEngine/releases). Install it with `npm install ./tea-engine-core-0.2.0.tgz` and add `tsx` as a development dependency. Follow [the room tutorial](docs/engine.md#1-author-a-level) to create the assets. The package is distributed through GitHub Releases.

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
| Real-time rendering | Custom GLSL material shading, filtered shadows, volumetric shafts, ambient occlusion, planar water reflections, ripples, HDR, exposure and bloom |
| Interactive water | Displaced surfaces, queryable swell, breakers and wet sand, bow waves and spray, drifting foam, impact rings, masked puddles and volumetric waterfalls with terrain collisions and mist |
| Environment | Blended skies, adjustable day length, clear skies, clouds, rain, thunderstorms and shelter |
| Gameplay | First-person movement, keyboard, mouse and touch input, actors, browser audio and photography |
| Inspection | Render passes, side-by-side comparison and exportable look presets in the starter |

TeaEngine works best in spaces with fixed architecture and moving props. Three.js supplies cameras, scene objects and GPU infrastructure. The browser samples precomputed indirect light. Moving a prop changes its direct shadow but does not recompute bounced light. Meridian reuses one bake across the day. Author multiple skies to change the baked lighting through the cycle.

## Build and test the engine

| Command in this checkout | Result |
| --- | --- |
| `npm run build` | Type-check and build the four browser examples into `dist/` |
| `npm run engine` | Create the installable SDK under `release/` |
| `npm run starter` | Build the SDK, bake Sun Court and create `release/TeaEngine-starter.zip` |
| `npm run relight` | Repack Meridian and replace its checked-in lighting |
| `npm run relight:water` | Rebuild only Tidewater's geometry and lighting. Runtime water edits need no bake. |
| `npm run relight:foundry` | Rebuild the workshop. The first run downloads three CC0 material sets from Poly Haven. |
| `npm run test:native` | Compile the solver and run unit and light transport tests |
| `npm run verify` | Run the native tests, build, exercise the examples and test the extracted starter and guide code in Chromium |

Building new lighting requires a C++17 toolchain. Install Visual Studio Build Tools with C++ on Windows, or provide `c++` or `CXX` for a GCC-compatible compiler. For browser tests, run `npx playwright install chromium` or set `CHROME_PATH`. Players only need a browser.

## Documentation

- [Game development playbook](docs/gameplay.md) covers project structure, objectives, assets, controls, performance and deployment.
- [Engine reference](docs/engine.md) walks through an authored room, the compiler, renderer, inspector and APIs.
- [Surfaces and light](docs/finishes.md) describes the Foundry example and the 0.2 rendering features.
- [Interactive water](docs/water.md) adds a puddle to Sun Court and covers pools, lakes, waterfalls, boat wakes and breaking waves. Run `npm run starter` in this checkout to build a ZIP with the matching water API.
- [Relay](docs/relay.md) adds a mission, a reset and automated tests to the starter.
- [Agent guide](AGENTS.md) maps changes to source files and verification commands.

## License

TeaEngine and its included examples use the [MIT license](LICENSE). See [third-party notices](public/third-party.txt) for bundled libraries and fonts. Stillwater's game content is distributed separately and is outside this license.
