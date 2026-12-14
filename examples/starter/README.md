# Sun Court

A small first-person game built with TeaEngine. Walk close to all three chimes. Use WASD to move, drag to look and press R to start over. On a touch screen use the left side to walk and the right to look.

## Building your own game

Read [AGENTS.md](AGENTS.md) for the project workflow. The extracted ZIP includes `docs/gameplay.md` for new games, `docs/relay.md` for a tested mission, `docs/water.md` for a walkable puddle and other water examples, and `docs/engine.md` for API details. If reading the template inside the engine checkout, look in the root `docs` directory.

## Run

Install Node 22.12 or newer. In an engine checkout, first run `npm run starter` from the repository root and extract `release/TeaEngine-starter.zip` into a fresh folder. From the extracted folder, run `npm ci` and `npm run dev`. Open the local URL printed by Vite. Level data, textures, lighting and the TeaEngine package ship with this project. The browser does not need a connection to any external service.

## Tune the light

Open `/lab.html` on the same server to inspect the chimes and the courtyard. Press **B** to compare a render pass with the final image. Press **T** to adjust the scene and **O** to preview the original. Choose **Save preset** and use the downloaded `sun-court-look.json` in place of the file beside `main.ts`. Both the game and inspector import it. These changes do not require a bake.

## Try a moving sky

In the inspector, choose **Day cycle** under **Time of day**. Pick a forecast in **Adjust look → Environment → Weather**, or press **K**. The inspector previews the changes independently of the saved look.

To make the game start on a rainy afternoon with a five-minute day, add the following just before `runtime.start()` in `main.ts`. This works with the one sky already baked into Sun Court.

```ts
await r.setTime(16.5)
await r.setWeather('rain', 0)
await r.setDayCycle(300)
```

While playing, `await r.setDayCycle(0)` holds the current time. Use `await r.setWeather('clear', 5)` to clear the sky over five seconds and let puddles dry gradually.

## Make it yours

- To change the browser tab icon, replace `public/assets/TeaEngine-favicon.svg` in the extracted project or edit the icon links in `index.html` and `lab.html`.
- Change the rules, camera, audio or controls in `main.ts`. Vite reloads these changes.
- Edit `level.ts` to change the geometry, material descriptions, chime positions, sky or sun. Run `npm run relight` to regenerate the textures, world and lighting. This step requires a C++17 compiler. Use Visual Studio C++ Build Tools, clang++ or g++.
- `npm run quick` makes a fast draft. `npm run build` type-checks and writes a site to `dist`. Serve that directory over HTTP or HTTPS.
- The package in `vendor` contains the complete compiled runtime and authoring tools. Open `node_modules/@tea-engine/core/README.md` for the engine API.

This project uses a local npm archive. Keep the vendor folder and lockfile together when you copy the starter.
